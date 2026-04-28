/**
 * COFFRE-FFORT — Firmware ESP32
 * Lecture RFID RC522 + Servomoteur
 * Communication Wi-Fi + MQTT + API REST avec fallback local
 *
 * VERSION SIMPLIFIÉE — capteurs intrusion désactivés
 *
 * Dépendances (Arduino Library Manager) :
 *   - MFRC522         by GithubCommunity
 *   - ESP32Servo      by Kevin Harrington
 *   - PubSubClient    by Nick O'Leary
 *   - ArduinoJson     by Benoit Blanchon
 *   - WiFiClientSecure (inclus ESP32 Arduino core)
 *   - ArduinoOTA      (inclus ESP32 Arduino core)
 */

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoOTA.h>
#include <SPI.h>
#include <MFRC522.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <Preferences.h>

// ─────────────────────────────────────────────
//  CONFIGURATION — à adapter à votre réseau
// ─────────────────────────────────────────────
#define WIFI_SSID        "CFAINSTA_STUDENTS"
#define WIFI_PASSWORD    "Cf@InSt@-$tUd3nT"

#define API_HOST         "172.16.8.113"
#define API_PORT         3002
#define API_TOKEN        "fd5a31468bf981d778284922f9b53a7a69d2b947c3fe6fbd982cfddde2cd0a28"

#define MQTT_BROKER      "172.16.8.113"
#define MQTT_PORT        11883
#define MQTT_USER        "esp32_coffre"
#define MQTT_PASS        "97b7a4cb6ea4c66fb855b4ec5a006aac"
#define MQTT_TOPIC_LOG   "coffre/logs"
#define MQTT_TOPIC_ALERT "coffre/alerts"
#define MQTT_TOPIC_CMD   "coffre/commands"
#define MQTT_CLIENT_ID   "coffre-esp32-001"

// ─────────────────────────────────────────────
//  BROCHES
// ─────────────────────────────────────────────
// RC522 SPI
#define RC522_SS_PIN     5
#define RC522_RST_PIN    22

// SPI
#define SPI_SCK          18
#define SPI_MISO         19
#define SPI_MOSI         23

// Servomoteur
#define SERVO_PIN        13

// LEDs & Buzzer
#define LED_GREEN        26
#define LED_RED          27
#define BUZZER_PIN       14

// ─────────────────────────────────────────────
//  CONSTANTES
// ─────────────────────────────────────────────
#define SERVO_OPEN_DEG   90
#define SERVO_CLOSE_DEG  0
#define LOCK_TIMEOUT_MS  5000
#define API_TIMEOUT_MS   3000
#define RECONNECT_DELAY  5000
#define OTA_HOSTNAME     "coffre-esp32"
#define OTA_PASSWORD     "coffre2024"

// ─────────────────────────────────────────────
//  ÉTAT GLOBAL
// ─────────────────────────────────────────────
enum CoffreState { LOCKED, UNLOCKED };
volatile CoffreState coffreState = LOCKED;

unsigned long unlockTime    = 0;
unsigned long lastReconnect = 0;

// ─────────────────────────────────────────────
//  INSTANCES
// ─────────────────────────────────────────────
MFRC522       rfid(RC522_SS_PIN, RC522_RST_PIN);
Servo         coffreServo;
WiFiClient    wifiClient;
PubSubClient  mqttClient(wifiClient);
Preferences   prefs;

// ─────────────────────────────────────────────
//  PROTOTYPES
// ─────────────────────────────────────────────
void     setupWiFi();
void     setupOTA();
void     setupMQTT();
void     reconnectMQTT();
bool     verifyBadgeAPI(const String& uid, String& ownerName);
bool     verifyBadgeLocal(const String& uid);
void     cacheAuthorizedBadge(const String& uid);
void     openCoffre();
void     closeCoffre();
void     mqttCallback(char* topic, byte* payload, unsigned int length);
void     publishLog(const String& uid, const String& owner,
                    bool granted, const String& reason);
String   getUID();
void     blinkLed(int pin, int times, int ms);
void     beepBuzzer(int times);

// ═══════════════════════════════════════════════════════════════
//  SETUP
// ═══════════════════════════════════════════════════════════════
void setup() {
    Serial.begin(115200);
    Serial.println(F("\n\n[BOOT] Coffre-ffort v1.0 démarrage..."));

    // GPIO
    pinMode(LED_GREEN,  OUTPUT);
    pinMode(LED_RED,    OUTPUT);
    pinMode(BUZZER_PIN, OUTPUT);

    digitalWrite(LED_RED,   HIGH);
    digitalWrite(LED_GREEN, LOW);

    // SPI + RFID
    SPI.begin(SPI_SCK, SPI_MISO, SPI_MOSI, RC522_SS_PIN);
    rfid.PCD_Init();
    delay(100);
    rfid.PCD_DumpVersionToSerial();

    byte version = rfid.PCD_ReadRegister(rfid.VersionReg);
    Serial.printf("[RFID] Version registre : 0x%02X\n", version);
    if (version == 0x00 || version == 0xFF) {
        Serial.println(F("[RFID] *** ERREUR : RC522 NON DÉTECTÉ ! Vérifiez le câblage ***"));
    } else {
        Serial.println(F("[RFID] RC522 OK — en attente de badges..."));
    }

    // Servo — position fermée
    coffreServo.attach(SERVO_PIN);
    coffreServo.write(SERVO_CLOSE_DEG);
    delay(500);

    // NVS (cache badges locaux)
    prefs.begin("badges", false);

    // Réseau
    setupWiFi();
    setupOTA();
    setupMQTT();

    digitalWrite(LED_RED,   LOW);
    digitalWrite(LED_GREEN, HIGH);
    delay(500);
    digitalWrite(LED_GREEN, LOW);

    Serial.println(F("[BOOT] Système prêt. Passez un badge RFID...\n"));
}

// ═══════════════════════════════════════════════════════════════
//  LOOP
// ═══════════════════════════════════════════════════════════════
void loop() {
    unsigned long now = millis();

    // ── OTA ──────────────────────────────────────────────────
    ArduinoOTA.handle();

    // ── Maintien connexions ──────────────────────────────────
    if (WiFi.status() != WL_CONNECTED && now - lastReconnect > RECONNECT_DELAY) {
        Serial.println(F("[WiFi] Reconnexion..."));
        WiFi.reconnect();
        lastReconnect = now;
    }
    if (!mqttClient.connected() && now - lastReconnect > RECONNECT_DELAY) {
        reconnectMQTT();
        lastReconnect = now;
    }
    mqttClient.loop();

    // ── Refermeture automatique ───────────────────────────────
    if (coffreState == UNLOCKED && now - unlockTime > LOCK_TIMEOUT_MS) {
        Serial.println(F("[SERVO] Fermeture automatique."));
        closeCoffre();
    }

    // ── Lecture RFID ─────────────────────────────────────────
    if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
        return;
    }

    String uid = getUID();
    Serial.printf("[RFID] Badge détecté : %s\n", uid.c_str());
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();

    // ── Vérification badge ───────────────────────────────────
    String ownerName = "Inconnu";
    bool   granted   = false;

    if (WiFi.status() == WL_CONNECTED) {
        granted = verifyBadgeAPI(uid, ownerName);
    }
    if (!granted) {
        if (verifyBadgeLocal(uid)) {
            granted   = true;
            ownerName = "Cache local";
        }
    }

    // ── Action ───────────────────────────────────────────────
    if (granted) {
        Serial.printf("[ACCESS] Autorisé — %s\n", ownerName.c_str());
        blinkLed(LED_GREEN, 2, 200);
        beepBuzzer(1);
        openCoffre();
    } else {
        Serial.println(F("[ACCESS] Refusé."));
        blinkLed(LED_RED, 3, 150);
        beepBuzzer(3);
    }

    // ── Journal ──────────────────────────────────────────────
    publishLog(uid, ownerName, granted,
               granted ? "Badge autorisé" : "Badge refusé");
}

// ═══════════════════════════════════════════════════════════════
//  WI-FI
// ═══════════════════════════════════════════════════════════════
void setupWiFi() {
    Serial.printf("[WiFi] Connexion à %s ...\n", WIFI_SSID);
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

    int retries = 0;
    while (WiFi.status() != WL_CONNECTED && retries < 20) {
        delay(500);
        Serial.print('.');
        retries++;
    }
    if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("\n[WiFi] Connecté — IP : %s\n",
                      WiFi.localIP().toString().c_str());
    } else {
        Serial.println(F("\n[WiFi] ÉCHEC — mode hors-ligne actif."));
    }
}

// ═══════════════════════════════════════════════════════════════
//  OTA
// ═══════════════════════════════════════════════════════════════
void setupOTA() {
    ArduinoOTA.setHostname(OTA_HOSTNAME);
    ArduinoOTA.setPassword(OTA_PASSWORD);

    ArduinoOTA.onStart([]() {
        Serial.println(F("[OTA] Début de la mise à jour..."));
    });
    ArduinoOTA.onEnd([]() {
        Serial.println(F("\n[OTA] Mise à jour terminée. Redémarrage..."));
    });
    ArduinoOTA.onProgress([](unsigned int progress, unsigned int total) {
        Serial.printf("[OTA] Progression : %u%%\r", progress * 100 / total);
    });
    ArduinoOTA.onError([](ota_error_t error) {
        Serial.printf("[OTA] Erreur [%u]: ", error);
        if      (error == OTA_AUTH_ERROR)    Serial.println(F("Authentification échouée"));
        else if (error == OTA_BEGIN_ERROR)   Serial.println(F("Début échoué"));
        else if (error == OTA_CONNECT_ERROR) Serial.println(F("Connexion échouée"));
        else if (error == OTA_RECEIVE_ERROR) Serial.println(F("Réception échouée"));
        else if (error == OTA_END_ERROR)     Serial.println(F("Fin échouée"));
    });

    ArduinoOTA.begin();
    Serial.printf("[OTA] Prêt — hostname : %s\n", OTA_HOSTNAME);
}

// ═══════════════════════════════════════════════════════════════
//  MQTT
// ═══════════════════════════════════════════════════════════════
void setupMQTT() {
    mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
    mqttClient.setCallback(mqttCallback);
    reconnectMQTT();
}

void reconnectMQTT() {
    if (WiFi.status() != WL_CONNECTED) return;
    if (mqttClient.connected()) return;

    Serial.print(F("[MQTT] Connexion..."));
    if (mqttClient.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS)) {
        Serial.println(F(" OK"));
        mqttClient.subscribe(MQTT_TOPIC_CMD);
    } else {
        Serial.printf(" ÉCHEC rc=%d\n", mqttClient.state());
    }
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
    String msg;
    for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
    Serial.printf("[MQTT] Commande reçue : %s\n", msg.c_str());

    StaticJsonDocument<128> doc;
    if (deserializeJson(doc, msg)) return;

    const char* cmd = doc["cmd"];
    if (!cmd) return;

    if (strcmp(cmd, "open") == 0)       openCoffre();
    else if (strcmp(cmd, "close") == 0) closeCoffre();
}

// ═══════════════════════════════════════════════════════════════
//  VÉRIFICATION BADGE
// ═══════════════════════════════════════════════════════════════
bool verifyBadgeAPI(const String& uid, String& ownerName) {
    HTTPClient http;
    String url = String("http://") + API_HOST + ":" + API_PORT +
                 "/api/badges/verify/" + uid;

    http.begin(url);
    http.setTimeout(API_TIMEOUT_MS);
    http.addHeader("Authorization", String("Bearer ") + API_TOKEN);
    http.addHeader("Content-Type", "application/json");

    int code = http.GET();
    if (code == 200) {
        StaticJsonDocument<256> doc;
        DeserializationError err = deserializeJson(doc, http.getString());
        http.end();
        if (err) return false;

        bool granted = doc["authorized"] | false;
        if (granted) {
            ownerName = doc["owner"] | "Utilisateur";
            cacheAuthorizedBadge(uid);
        }
        return granted;
    }

    Serial.printf("[API] Erreur HTTP %d\n", code);
    http.end();
    return false;
}

bool verifyBadgeLocal(const String& uid) {
    return prefs.getBool(uid.c_str(), false);
}

void cacheAuthorizedBadge(const String& uid) {
    prefs.putBool(uid.c_str(), true);
}

// ═══════════════════════════════════════════════════════════════
//  SERVOMOTEUR
// ═══════════════════════════════════════════════════════════════
void openCoffre() {
    if (coffreState == UNLOCKED) return;
    Serial.println(F("[SERVO] Ouverture..."));
    coffreServo.write(SERVO_OPEN_DEG);
    coffreState = UNLOCKED;
    unlockTime  = millis();
}

void closeCoffre() {
    Serial.println(F("[SERVO] Fermeture..."));
    coffreServo.write(SERVO_CLOSE_DEG);
    delay(500);
    coffreState = LOCKED;
}

// ═══════════════════════════════════════════════════════════════
//  PUBLICATION MQTT
// ═══════════════════════════════════════════════════════════════
void publishLog(const String& uid, const String& owner,
                bool granted, const String& reason) {
    if (!mqttClient.connected()) return;

    StaticJsonDocument<256> doc;
    doc["device_id"] = MQTT_CLIENT_ID;
    doc["uid"]       = uid;
    doc["owner"]     = owner;
    doc["granted"]   = granted;
    doc["reason"]    = reason;
    doc["ts"]        = millis();

    char buf[256];
    serializeJson(doc, buf);
    mqttClient.publish(MQTT_TOPIC_LOG, buf);
}

// ═══════════════════════════════════════════════════════════════
//  UTILITAIRES
// ═══════════════════════════════════════════════════════════════
String getUID() {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
        if (rfid.uid.uidByte[i] < 0x10) uid += "0";
        uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    return uid;
}

void blinkLed(int pin, int times, int ms) {
    for (int i = 0; i < times; i++) {
        digitalWrite(pin, HIGH); delay(ms);
        digitalWrite(pin, LOW);  delay(ms);
    }
}

void beepBuzzer(int times) {
    for (int i = 0; i < times; i++) {
        digitalWrite(BUZZER_PIN, HIGH); delay(100);
        digitalWrite(BUZZER_PIN, LOW);  delay(100);
    }
}
