# RAPPORT TECHNIQUE — COFFRE-FFORT
## Système de Contrôle d'Accès RFID Connecté

---

**Projet :** Coffre-ffort — Système de sécurité IoT  
**Version :** 1.0  
**Date :** Avril 2026  
**Technologie :** ESP32 · Node.js · MySQL · MQTT · Docker  

---

# TABLE DES MATIÈRES

1. [Introduction et Objectifs du Projet](#1-introduction-et-objectifs-du-projet)
2. [Architecture Globale du Système](#2-architecture-globale-du-système)
3. [Composants Matériels](#3-composants-matériels)
4. [Schéma de Câblage ESP32](#4-schéma-de-câblage-esp32)
5. [Firmware ESP32 — Vue d'ensemble](#5-firmware-esp32--vue-densemble)
6. [Firmware ESP32 — Lecture RFID](#6-firmware-esp32--lecture-rfid)
7. [Firmware ESP32 — Contrôle du Servomoteur](#7-firmware-esp32--contrôle-du-servomoteur)
8. [Firmware ESP32 — Communication Wi-Fi et API](#8-firmware-esp32--communication-wi-fi-et-api)
9. [Firmware ESP32 — Communication MQTT](#9-firmware-esp32--communication-mqtt)
10. [Firmware ESP32 — Fallback Local (Cache NVS)](#10-firmware-esp32--fallback-local-cache-nvs)
11. [Base de Données MySQL](#11-base-de-données-mysql)
12. [Schéma Relationnel de la Base de Données](#12-schéma-relationnel-de-la-base-de-données)
13. [API Backend — Architecture Express.js](#13-api-backend--architecture-expressjs)
14. [API Backend — Authentification JWT](#14-api-backend--authentification-jwt)
15. [API Backend — Gestion des Badges RFID](#15-api-backend--gestion-des-badges-rfid)
16. [API Backend — Journaux et Statistiques](#16-api-backend--journaux-et-statistiques)
17. [Sécurité — Couches de Protection](#17-sécurité--couches-de-protection)
18. [Broker MQTT Mosquitto](#18-broker-mqtt-mosquitto)
19. [Interface Web Frontend](#19-interface-web-frontend)
20. [Infrastructure Docker](#20-infrastructure-docker)
21. [Surveillance avec Grafana](#21-surveillance-avec-grafana)
22. [Flux Complet d'un Accès Autorisé](#22-flux-complet-dun-accès-autorisé)
23. [Flux Complet d'un Accès Refusé](#23-flux-complet-dun-accès-refusé)
24. [Gestion des Pannes et Résilience](#24-gestion-des-pannes-et-résilience)
25. [Guide de Déploiement](#25-guide-de-déploiement)
26. [Tests et Scénarios de Validation](#26-tests-et-scénarios-de-validation)
27. [Points d'Amélioration et Évolutions Futures](#27-points-damélioration-et-évolutions-futures)
28. [Conclusion](#28-conclusion)
29. [Annexe A — Référence des Endpoints API](#annexe-a--référence-des-endpoints-api)
30. [Annexe B — Variables d'Environnement](#annexe-b--variables-denvironnement)

---

# 1. Introduction et Objectifs du Projet

## 1.1 Contexte

Le projet **Coffre-ffort** est un système de contrôle d'accès physique basé sur la technologie RFID (Radio Frequency Identification). Il permet de gérer l'ouverture et la fermeture sécurisée d'un coffre ou d'une porte à l'aide de badges électroniques sans contact, tout en centralisant l'enregistrement des accès dans une base de données accessible depuis une interface web.

Ce type de système répond à un besoin croissant en entreprise : remplacer les clés mécaniques traditionnelles par des solutions électroniques auditables, révocables à distance et journalisées.

## 1.2 Objectifs Fonctionnels

Le système doit répondre aux exigences suivantes :

- **Contrôle d'accès physique** : déverrouiller un coffre lorsqu'un badge RFID autorisé est présenté
- **Gestion centralisée** : permettre à un administrateur d'ajouter, modifier ou révoquer des badges depuis une interface web
- **Journalisation complète** : enregistrer chaque tentative d'accès (autorisée ou refusée) avec horodatage
- **Alertes d'intrusion** : détecter et signaler les tentatives d'accès non autorisées
- **Fonctionnement hors-ligne** : continuer à fonctionner sans connexion réseau via un cache local
- **Supervision en temps réel** : visualiser l'état du système via un tableau de bord web et Grafana

## 1.3 Objectifs Non-Fonctionnels

- **Sécurité** : protection contre les injections SQL, XSS, brute force, tokens révocables
- **Résilience** : fallback automatique en cas de coupure réseau
- **Conteneurisation** : déploiement simplifié via Docker Compose
- **Maintenabilité** : code structuré, logs centralisés, séparation des responsabilités

## 1.4 Technologies Utilisées

| Couche | Technologie | Rôle |
|--------|-------------|------|
| Microcontrôleur | ESP32 (Xtensa LX6) | Lecture RFID, contrôle servo |
| Lecteur RFID | MFRC522 (RC522) | Lecture badges Mifare 13.56 MHz |
| Servomoteur | MG996R | Mécanisme de verrouillage |
| Backend | Node.js 18 + Express | API REST |
| Base de données | MySQL 8.0 | Persistance des données |
| Messagerie | MQTT (Mosquitto) | Communication temps réel |
| Frontend | HTML5 + CSS3 + JS Vanilla | Interface d'administration |
| Supervision | Grafana 10.2 | Tableaux de bord |
| Infrastructure | Docker + Nginx | Déploiement et proxy |

---

# 2. Architecture Globale du Système

## 2.1 Vue d'ensemble

Le système est organisé en plusieurs couches communicantes :

```
┌────────────────────────────────────────────────────────────────────┐
│                    RÉSEAU LOCAL Wi-Fi 172.16.8.0/24                │
│                                                                      │
│  ┌──────────────────┐   HTTP/REST    ┌──────────────────────────┐  │
│  │   ESP32          │───────────────►│  Backend Node.js          │  │
│  │  ┌────────────┐  │  GET /verify   │  Port 3002 (ext)          │  │
│  │  │ RC522 RFID │  │                │  Port 3000 (int)          │  │
│  │  │ Servo MG996│  │   MQTT pub     │                           │  │
│  │  │ LED + Buzz │  │───────────────►│  ┌──────────────────────┐ │  │
│  │  └────────────┘  │                │  │ Auth JWT  │ Badges    │ │  │
│  └──────────────────┘                │  │ Logs      │ Users     │ │  │
│                                      │  └──────────────────────┘ │  │
│  ┌──────────────────┐                └────────────┬──────────────┘  │
│  │ Mosquitto MQTT   │◄────── sub/pub ────────────►│                 │
│  │ Port 11883 (ext) │                        ┌────▼─────────────┐  │
│  │ Port 1883  (int) │                        │   MySQL 8.0      │  │
│  └──────────────────┘                        │   coffre_db      │  │
│                                              │  ┌────────────┐  │  │
│  ┌──────────────────┐   HTTP /api/           │  │ users      │  │  │
│  │ Frontend (Nginx) │──────────────────────► │  │ badges     │  │  │
│  │ Port 8082 (ext)  │                        │  │ access_logs│  │  │
│  │ Dashboard SPA    │                        │  │ devices    │  │  │
│  └──────────────────┘                        │  │ audit_log  │  │  │
│                                              └────────────────┘  │
│  ┌──────────────────┐                        ┌──────────────────┐  │
│  │ Grafana :3003    │◄──── MySQL direct ─────│   MySQL 8.0      │  │
│  │ Dashboards       │                        └──────────────────┘  │
│  └──────────────────┘                                              │
└────────────────────────────────────────────────────────────────────┘
```

## 2.2 Adressage Réseau Docker

Chaque service dispose d'une adresse IP fixe dans le réseau Docker interne `172.20.0.0/24` :

| Service | Adresse IP | Ports exposés |
|---------|-----------|---------------|
| MySQL | 172.20.0.2 | 3307:3306 |
| Mosquitto MQTT | 172.20.0.3 | 11883:1883, 19001:9001 |
| Backend Node.js | 172.20.0.4 | 3002:3000 |
| Frontend Nginx | 172.20.0.5 | 8082:80 |
| Grafana | 172.20.0.6 | 3003:3000 |
| phpMyAdmin | 172.20.0.7 | 8083:80 |

## 2.3 Flux de Communication

Les échanges entre les composants suivent des protocoles distincts selon la nature des données :

- **HTTP REST** : utilisé pour les requêtes de vérification de badge (ESP32 → Backend) et toutes les opérations CRUD du dashboard
- **MQTT** : utilisé pour la communication asynchrone des événements (accès, alertes) de l'ESP32 vers le backend
- **MySQL** : connexion directe du backend et de Grafana à la base de données

---

# 3. Composants Matériels

## 3.1 L'ESP32

L'ESP32 est le cœur du dispositif physique. Ce microcontrôleur double cœur (Xtensa LX6 cadencé à 240 MHz) dispose nativement du Wi-Fi 802.11 b/g/n et du Bluetooth, ce qui en fait un choix idéal pour les projets IoT.

**Caractéristiques utilisées dans ce projet :**
- Wi-Fi intégré pour la connexion au réseau local
- Plusieurs interfaces SPI pour communiquer avec le RC522
- Sortie PWM pour commander le servomoteur
- Stockage NVS (Non-Volatile Storage) pour le cache local des badges
- GPIO multiples pour les LEDs et le buzzer

## 3.2 Le Lecteur RFID RC522 (MFRC522)

Le module RC522 est un lecteur/graveur RFID opérant à la fréquence **13,56 MHz**, compatible avec les cartes et badges Mifare Classic, Mifare Ultralight et ISO 14443A.

**Communication avec l'ESP32 :** via le bus SPI (Serial Peripheral Interface)

| Signal SPI | GPIO ESP32 | Description |
|-----------|-----------|-------------|
| SCK (horloge) | GPIO 18 | Signal d'horloge synchrone |
| MISO | GPIO 19 | Données ESP32 ← RC522 |
| MOSI | GPIO 23 | Données ESP32 → RC522 |
| SS (Chip Select) | GPIO 5 | Sélection du périphérique |
| RST (Reset) | GPIO 22 | Réinitialisation du module |

Chaque badge RFID possède un identifiant unique (UID) de 4 ou 7 octets codé en hexadécimal. C'est cet UID qui est utilisé comme identifiant dans la base de données.

## 3.3 Le Servomoteur MG996R

Le servomoteur est le composant mécanique qui assure le verrouillage et le déverrouillage du coffre. Le MG996R est un servo à engrenages métalliques offrant un couple de 9.4 kg·cm.

**Principe de fonctionnement :**
- Le servo reçoit un signal PWM (Pulse Width Modulation) sur son fil de signal (GPIO 13)
- La largeur d'impulsion détermine la position angulaire du servo
- Position fermée : **0°** (verrou engagé)
- Position ouverte : **90°** (verrou dégagé)

**Important concernant l'alimentation :** Le servomoteur consomme jusqu'à 2,5A sous charge, ce qui dépasse largement les capacités de l'ESP32 (max 40mA par GPIO). Il doit être alimenté par une source 5V dédiée.

## 3.4 Signalisation — LEDs et Buzzer

| Composant | GPIO | Signal |
|-----------|------|--------|
| LED verte | GPIO 26 | Accès autorisé (2 clignotements) |
| LED rouge | GPIO 27 | Accès refusé (3 clignotements) / alarme |
| Buzzer actif | GPIO 14 | 1 bip = autorisé, 3 bips = refusé |

---

# 4. Schéma de Câblage ESP32

## 4.1 Connexions RC522 ↔ ESP32

```
       ESP32                    RC522 (MFRC522)
    ┌─────────┐               ┌──────────────┐
    │  GPIO18 │──── SCK  ────►│ SCK          │
    │  GPIO19 │◄─── MISO ─────│ MISO         │
    │  GPIO23 │──── MOSI ────►│ MOSI         │
    │  GPIO 5 │──── SDA/SS ──►│ SDA          │
    │  GPIO22 │──── RST  ────►│ RST          │
    │    3.3V │──── VCC  ────►│ 3.3V         │
    │     GND │──── GND  ────►│ GND          │
    └─────────┘               └──────────────┘
```

## 4.2 Connexions Servomoteur ↔ ESP32

```
       ESP32                  Servo MG996R
    ┌─────────┐               ┌──────────────┐
    │  GPIO13 │──── Signal ──►│ Fil Orange   │
    │     GND │──── GND   ────│ Fil Marron   │
    └─────────┘               │ Fil Rouge  ──┤◄── 5V externe
                              └──────────────┘
```

**Note critique :** Le fil rouge du servo (VCC 5V) DOIT être connecté à une alimentation externe 5V, pas au 5V de l'ESP32. L'ESP32 ne peut pas fournir le courant nécessaire au servo sous charge.

## 4.3 Connexions LEDs et Buzzer

```
       ESP32                  
    ┌─────────┐    330Ω        
    │  GPIO26 │───[R]───┤►├── GND   (LED Verte)
    │  GPIO27 │───[R]───┤►├── GND   (LED Rouge)
    │  GPIO14 │─────────[BUZ]─ GND  (Buzzer actif)
    └─────────┘               
```

Les résistances de 330Ω limitent le courant dans les LEDs à environ 10mA, protégeant les GPIO de l'ESP32.

## 4.4 Tableau de Câblage Complet

```
┌────────────────────────────────────────────────────────────┐
│  COMPOSANT      │  BROCHE COMPOSANT  │  GPIO ESP32          │
├────────────────────────────────────────────────────────────┤
│  RC522 RFID     │  SCK               │  GPIO 18             │
│  RC522 RFID     │  MISO              │  GPIO 19             │
│  RC522 RFID     │  MOSI              │  GPIO 23             │
│  RC522 RFID     │  SS/SDA            │  GPIO 5              │
│  RC522 RFID     │  RST               │  GPIO 22             │
│  RC522 RFID     │  3.3V              │  3.3V                │
│  RC522 RFID     │  GND               │  GND                 │
├────────────────────────────────────────────────────────────┤
│  Servo MG996R   │  Signal (Orange)   │  GPIO 13             │
│  Servo MG996R   │  GND (Marron)      │  GND                 │
│  Servo MG996R   │  VCC (Rouge)       │  5V EXTERNE          │
├────────────────────────────────────────────────────────────┤
│  LED Verte      │  Anode (+)         │  GPIO 26 (via 330Ω)  │
│  LED Rouge      │  Anode (+)         │  GPIO 27 (via 330Ω)  │
│  Buzzer actif   │  +                 │  GPIO 14             │
└────────────────────────────────────────────────────────────┘
```

---

# 5. Firmware ESP32 — Vue d'ensemble

## 5.1 Structure du Firmware

Le firmware (`esp32/coffre_rfid/coffre_rfid.ino`) est organisé en plusieurs sections fonctionnelles :

```
coffre_rfid.ino
├── Includes & Defines
│   ├── Configuration réseau (SSID, mot de passe)
│   ├── Configuration API (hôte, port, token)
│   ├── Configuration MQTT (broker, credentials, topics)
│   ├── Définition des broches GPIO
│   └── Constantes système (angles servo, timeouts)
├── Variables globales
│   └── État du coffre (LOCKED / UNLOCKED)
├── setup()
│   ├── Init GPIO (LEDs, buzzer)
│   ├── Init SPI + RC522
│   ├── Init servomoteur (position fermée)
│   ├── Init NVS (cache local)
│   ├── Connexion Wi-Fi
│   └── Connexion MQTT
└── loop()
    ├── Maintien connexions (Wi-Fi + MQTT)
    ├── Fermeture automatique (timeout 5s)
    ├── Lecture badge RFID
    ├── Vérification (API ou cache local)
    ├── Action (ouverture ou refus)
    └── Publication log MQTT
```

## 5.2 Bibliothèques Utilisées

```cpp
#include <Arduino.h>         // Framework Arduino de base
#include <WiFi.h>            // Connexion Wi-Fi ESP32
#include <HTTPClient.h>      // Requêtes HTTP vers l'API REST
#include <PubSubClient.h>    // Client MQTT
#include <SPI.h>             // Bus SPI pour le RC522
#include <MFRC522.h>         // Pilote du lecteur RFID RC522
#include <ESP32Servo.h>      // Contrôle servo adapté à l'ESP32
#include <ArduinoJson.h>     // Sérialisation/désérialisation JSON
#include <Preferences.h>     // Stockage clé-valeur NVS (flash)
```

## 5.3 Configuration des Constantes

```cpp
// ─── Angles du servomoteur ─────────────────────────────────
#define SERVO_OPEN_DEG   90   // Position ouverte : 90 degrés
#define SERVO_CLOSE_DEG   0   // Position fermée  :  0 degré

// ─── Temporisations ────────────────────────────────────────
#define LOCK_TIMEOUT_MS  5000  // Fermeture auto après 5 secondes
#define API_TIMEOUT_MS   3000  // Timeout requête HTTP : 3 secondes
#define RECONNECT_DELAY  5000  // Délai entre reconnexions
```

## 5.4 Machine d'État du Coffre

Le coffre possède deux états représentés par l'énumération `CoffreState` :

```
        Badge autorisé
   LOCKED ──────────────► UNLOCKED
     ▲                        │
     │                        │
     │   Timeout 5s           │
     └────────────────────────┘
     │                        │
     │   Commande MQTT "close" │
     └────────────────────────┘
```

```cpp
enum CoffreState { LOCKED, UNLOCKED };
volatile CoffreState coffreState = LOCKED;
```

Le mot-clé `volatile` indique au compilateur que cette variable peut être modifiée de façon imprévue (interruption, callback MQTT), empêchant toute optimisation incorrecte.

---

# 6. Firmware ESP32 — Lecture RFID

## 6.1 Initialisation du RC522

Dans la fonction `setup()`, le bus SPI est initialisé avant le lecteur RFID :

```cpp
// Initialisation du bus SPI avec les broches définies
SPI.begin(SPI_SCK, SPI_MISO, SPI_MOSI, RC522_SS_PIN);

// Initialisation du lecteur RC522
rfid.PCD_Init();
delay(100);  // Pause pour la stabilisation

// Vérification de la présence du module
byte version = rfid.PCD_ReadRegister(rfid.VersionReg);
Serial.printf("[RFID] Version registre : 0x%02X\n", version);

if (version == 0x00 || version == 0xFF) {
    Serial.println("[RFID] *** ERREUR : RC522 NON DÉTECTÉ ! ***");
} else {
    Serial.println("[RFID] RC522 OK — en attente de badges...");
}
```

La lecture du registre de version est un test de diagnostic essentiel. Si le résultat est `0x00` ou `0xFF`, cela indique un problème de câblage (bus SPI non fonctionnel). Un module RC522 fonctionnel retourne généralement `0x91` ou `0x92`.

## 6.2 Boucle de Lecture

Dans `loop()`, la détection d'un badge est non-bloquante :

```cpp
// Vérification non-bloquante : retourne false si aucun badge
if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(50);   // Pause courte pour éviter de saturer le CPU
    return;      // Revenir au début du loop si aucun badge
}

// Badge détecté : lire l'UID
String uid = getUID();
Serial.printf("[RFID] Badge détecté : %s\n", uid.c_str());

// Arrêter la communication avec le badge
rfid.PICC_HaltA();
rfid.PCD_StopCrypto1();
```

Le double appel `PICC_HaltA()` + `PCD_StopCrypto1()` est nécessaire pour terminer correctement la session RFID et permettre la détection d'un prochain badge.

## 6.3 Extraction de l'UID

La fonction `getUID()` convertit les octets bruts de l'UID en chaîne hexadécimale :

```cpp
String getUID() {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
        if (rfid.uid.uidByte[i] < 0x10) uid += "0";  // Padding zéro
        uid += String(rfid.uid.uidByte[i], HEX);       // Conversion hex
    }
    uid.toUpperCase();  // Ex: "AABBCCDD" ou "BDF7C52A"
    return uid;
}
```

**Exemple de sortie :** Un badge avec les octets `[0xBD, 0xF7, 0xC5, 0x2A]` produit l'UID `"BDF7C52A"`.

## 6.4 Exemple de Sortie Série lors d'une Lecture

```
[RFID] Badge détecté : BDF7C52A
[API]  Vérification en cours...
[API]  Réponse 200 — autorisé: true, owner: "Jean Dupont"
[ACCESS] Autorisé — Jean Dupont
[SERVO] Ouverture...
[MQTT] Log publié sur coffre/logs
```

---

# 7. Firmware ESP32 — Contrôle du Servomoteur

## 7.1 Initialisation

Le servomoteur est initialisé en position fermée dès le démarrage :

```cpp
// Attacher le servo à la broche PWM GPIO 13
coffreServo.attach(SERVO_PIN);  // SERVO_PIN = 13

// Positionner immédiatement en position fermée
coffreServo.write(SERVO_CLOSE_DEG);  // 0 degré
delay(500);  // Laisser le temps au servo d'atteindre sa position
```

L'utilisation de la bibliothèque **ESP32Servo** (et non la bibliothèque Servo standard) est obligatoire sur ESP32 car les fréquences PWM par défaut d'Arduino sont incompatibles avec le timer de l'ESP32.

## 7.2 Fonction d'Ouverture

```cpp
void openCoffre() {
    // Vérification anti-doublon : ignorer si déjà ouvert
    if (coffreState == UNLOCKED) return;

    Serial.println("[SERVO] Ouverture...");

    // Envoyer le signal PWM pour 90 degrés
    coffreServo.write(SERVO_OPEN_DEG);   // = 90

    // Mettre à jour l'état et enregistrer le timestamp
    coffreState = UNLOCKED;
    unlockTime  = millis();  // Début du countdown de 5 secondes
}
```

## 7.3 Fonction de Fermeture

```cpp
void closeCoffre() {
    Serial.println("[SERVO] Fermeture...");

    // Envoyer le signal PWM pour 0 degré
    coffreServo.write(SERVO_CLOSE_DEG);  // = 0
    delay(500);  // Pause pour que le servo atteigne sa position

    // Mettre à jour l'état
    coffreState = LOCKED;
}
```

## 7.4 Fermeture Automatique

Le système de fermeture automatique est géré dans `loop()` :

```cpp
// Fermeture automatique après LOCK_TIMEOUT_MS (5000 ms)
if (coffreState == UNLOCKED && millis() - unlockTime > LOCK_TIMEOUT_MS) {
    Serial.println("[SERVO] Fermeture automatique.");
    closeCoffre();
}
```

**Chronogramme du servo lors d'un accès autorisé :**

```
Position
   90° ──────────────────────────────────────────┐
              │                                   │
              │    [Accès autorisé]               │   [Timeout 5s]
    0° ───────┘                                   └──────────────►
              t0                                  t0+5s

         openCoffre()                         closeCoffre()
```

## 7.5 Contrôle à Distance via MQTT

Le coffre peut aussi être commandé à distance via le topic MQTT `coffre/commands` :

```cpp
void mqttCallback(char* topic, byte* payload, unsigned int length) {
    // Reconstruction du message
    String msg;
    for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];

    // Désérialisation JSON
    StaticJsonDocument<128> doc;
    if (deserializeJson(doc, msg)) return;

    const char* cmd = doc["cmd"];
    if (!cmd) return;

    // Exécution de la commande
    if (strcmp(cmd, "open") == 0)       openCoffre();
    else if (strcmp(cmd, "close") == 0) closeCoffre();
}
```

**Format du message MQTT de commande :**
```json
{ "cmd": "open" }
{ "cmd": "close" }
```

---

# 8. Firmware ESP32 — Communication Wi-Fi et API

## 8.1 Connexion Wi-Fi

```cpp
void setupWiFi() {
    Serial.printf("[WiFi] Connexion à %s ...\n", WIFI_SSID);
    WiFi.mode(WIFI_STA);              // Mode station (client)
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
        Serial.println("\n[WiFi] ÉCHEC — mode hors-ligne actif.");
    }
}
```

Le système tente 20 fois de se connecter (soit 10 secondes au maximum) avant de passer en mode hors-ligne. En mode hors-ligne, seul le cache NVS local est utilisé pour la vérification des badges.

## 8.2 Vérification d'un Badge via l'API REST

```cpp
bool verifyBadgeAPI(const String& uid, String& ownerName) {
    HTTPClient http;

    // Construction de l'URL : http://172.16.8.55:3002/api/badges/verify/AABBCCDD
    String url = String("http://") + API_HOST + ":" + API_PORT +
                 "/api/badges/verify/" + uid;

    http.begin(url);
    http.setTimeout(API_TIMEOUT_MS);  // Timeout 3 secondes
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
            cacheAuthorizedBadge(uid);  // Mise en cache pour usage hors-ligne
        }
        return granted;
    }

    Serial.printf("[API] Erreur HTTP %d\n", code);
    http.end();
    return false;
}
```

**Réponse attendue de l'API (HTTP 200) :**
```json
{
  "authorized": true,
  "owner": "Jean Dupont",
  "reason": "Badge inconnu"
}
```

## 8.3 Logique de Décision

La logique de vérification dans `loop()` suit une priorité claire :

```cpp
String ownerName = "Inconnu";
bool   granted   = false;

// 1. Tentative via l'API si Wi-Fi disponible
if (WiFi.status() == WL_CONNECTED) {
    granted = verifyBadgeAPI(uid, ownerName);
}

// 2. Fallback sur le cache local si API échoue ou pas de Wi-Fi
if (!granted) {
    if (verifyBadgeLocal(uid)) {
        granted   = true;
        ownerName = "Cache local";
    }
}

// 3. Action selon le résultat
if (granted) {
    blinkLed(LED_GREEN, 2, 200);  // 2 clignotements verts
    beepBuzzer(1);                // 1 bip
    openCoffre();
} else {
    blinkLed(LED_RED, 3, 150);    // 3 clignotements rouges
    beepBuzzer(3);                // 3 bips
}
```

## 8.4 Reconnexion Automatique

Le système surveille en permanence l'état de la connexion et tente de se reconnecter :

```cpp
unsigned long now = millis();

// Vérification et reconnexion Wi-Fi
if (WiFi.status() != WL_CONNECTED && now - lastReconnect > RECONNECT_DELAY) {
    Serial.println("[WiFi] Reconnexion...");
    WiFi.reconnect();
    lastReconnect = now;
}

// Vérification et reconnexion MQTT
if (!mqttClient.connected() && now - lastReconnect > RECONNECT_DELAY) {
    reconnectMQTT();
    lastReconnect = now;
}
```

---

# 9. Firmware ESP32 — Communication MQTT

## 9.1 Configuration MQTT

```cpp
#define MQTT_BROKER      "172.16.8.55"
#define MQTT_PORT        11883
#define MQTT_USER        "esp32_coffre"
#define MQTT_PASS        "97b7a4cb6ea4c66fb855b4ec5a006aac"
#define MQTT_TOPIC_LOG   "coffre/logs"      // Publication des accès
#define MQTT_TOPIC_ALERT "coffre/alerts"    // Publication des alertes
#define MQTT_TOPIC_CMD   "coffre/commands"  // Réception des commandes
#define MQTT_CLIENT_ID   "coffre-esp32-001"
```

## 9.2 Connexion et Abonnement

```cpp
void setupMQTT() {
    mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
    mqttClient.setCallback(mqttCallback);  // Fonction appelée à réception
    reconnectMQTT();
}

void reconnectMQTT() {
    if (WiFi.status() != WL_CONNECTED) return;
    if (mqttClient.connected()) return;

    Serial.print("[MQTT] Connexion...");
    if (mqttClient.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS)) {
        Serial.println(" OK");
        // Abonnement au topic de commandes
        mqttClient.subscribe(MQTT_TOPIC_CMD);
    } else {
        Serial.printf(" ÉCHEC rc=%d\n", mqttClient.state());
    }
}
```

## 9.3 Publication d'un Log d'Accès

Après chaque tentative d'accès (autorisée ou refusée), l'ESP32 publie un message JSON sur le topic `coffre/logs` :

```cpp
void publishLog(const String& uid, const String& owner,
                bool granted, const String& reason) {
    if (!mqttClient.connected()) return;

    StaticJsonDocument<256> doc;
    doc["device_id"] = MQTT_CLIENT_ID;   // "coffre-esp32-001"
    doc["uid"]       = uid;               // ex: "BDF7C52A"
    doc["owner"]     = owner;             // ex: "Jean Dupont"
    doc["granted"]   = granted;           // true ou false
    doc["reason"]    = reason;            // ex: "Badge autorisé"
    doc["ts"]        = millis();          // Timestamp ESP32 (ms depuis boot)

    char buf[256];
    serializeJson(doc, buf);
    mqttClient.publish(MQTT_TOPIC_LOG, buf);
}
```

**Exemple de message MQTT publié :**
```json
{
  "device_id": "coffre-esp32-001",
  "uid": "BDF7C52A",
  "owner": "Jean Dupont",
  "granted": true,
  "reason": "Badge autorisé",
  "ts": 45231
}
```

## 9.4 Architecture des Topics MQTT

```
coffre/
├── logs        ← ESP32 publie (QoS 0) | Backend subscribe
├── alerts      ← ESP32 publie (QoS 1) | Backend subscribe
└── commands    ← Backend publie       | ESP32 subscribe
```

---

# 10. Firmware ESP32 — Fallback Local (Cache NVS)

## 10.1 Principe du Cache NVS

Le **NVS (Non-Volatile Storage)** est une zone de la mémoire flash de l'ESP32 organisée en paires clé-valeur, qui persiste même après un redémarrage ou une coupure d'alimentation.

Dans ce projet, le cache NVS stocke les UIDs des badges qui ont été vérifiés avec succès par l'API, permettant une authentification locale en cas d'indisponibilité du réseau.

## 10.2 Initialisation

```cpp
// Dans setup() — ouverture de l'espace de stockage "badges"
prefs.begin("badges", false);  // false = mode lecture/écriture
```

## 10.3 Mise en Cache d'un Badge Autorisé

Lors de chaque succès via l'API, le badge est automatiquement mis en cache :

```cpp
void cacheAuthorizedBadge(const String& uid) {
    // Stocke la paire clé-valeur : uid → true
    prefs.putBool(uid.c_str(), true);
    // Ex: "BDF7C52A" → true
}
```

## 10.4 Vérification dans le Cache

```cpp
bool verifyBadgeLocal(const String& uid) {
    // Recherche l'UID, retourne false si non trouvé
    return prefs.getBool(uid.c_str(), false);
}
```

## 10.5 Limites du Cache Local

- **Pas de révocation** : si un badge est désactivé dans la base de données, il reste valide dans le cache jusqu'à la prochaine synchronisation
- **Pas d'expiration** : les badges en cache ne ont pas de date de validité
- **Capacité limitée** : le NVS de l'ESP32 peut stocker environ 97 paires clé-valeur par namespace

Ces limites sont acceptables pour une utilisation de sauvegarde temporaire, mais la connexion réseau doit être rétablie le plus tôt possible pour garantir la cohérence avec la base de données.

---

# 11. Base de Données MySQL

## 11.1 Vue d'ensemble

La base de données `coffre_db` est organisée en **7 tables** couvrant tous les aspects du système :

| Table | Lignes estimées | Description |
|-------|----------------|-------------|
| `users` | < 100 | Comptes administrateurs |
| `devices` | < 10 | Coffres physiques (ESP32) |
| `badges` | < 1000 | Cartes RFID enregistrées |
| `badge_device_permissions` | < 5000 | Droits d'accès badge ↔ coffre |
| `access_logs` | Millions | Historique complet des accès |
| `intrusion_events` | < 10000 | Alertes d'intrusion |
| `revoked_tokens` | < 1000 | Blacklist tokens JWT |
| `audit_log` | < 100000 | Traçabilité des actions admin |

## 11.2 Table `users` — Comptes Utilisateurs

```sql
CREATE TABLE IF NOT EXISTS users (
    id            INT UNSIGNED      NOT NULL AUTO_INCREMENT,
    username      VARCHAR(50)       NOT NULL UNIQUE,
    email         VARCHAR(100)      NOT NULL UNIQUE,
    password_hash VARCHAR(255)      NOT NULL,   -- Hachage bcrypt rounds=12
    role          ENUM('admin','operator','viewer')
                  NOT NULL DEFAULT 'viewer',
    active        TINYINT(1)        NOT NULL DEFAULT 1,
    last_login    DATETIME,
    created_at    DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP
                  ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_username (username),
    INDEX idx_email    (email)
) ENGINE=InnoDB;
```

**Rôles disponibles :**
- `admin` : accès complet (gestion badges, utilisateurs, acquittement alertes)
- `operator` : consultation historique + acquittement alertes
- `viewer` : consultation dashboard uniquement

## 11.3 Table `badges` — Cartes RFID

```sql
CREATE TABLE IF NOT EXISTS badges (
    id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    uid         VARCHAR(20)   NOT NULL UNIQUE,  -- UID hex du badge RFID
    owner_name  VARCHAR(100)  NOT NULL,
    user_id     INT UNSIGNED,
    active      TINYINT(1)    NOT NULL DEFAULT 1,
    valid_from  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    valid_until DATETIME,            -- NULL = validité illimitée
    created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE INDEX idx_uid (uid),
    FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;
```

Le champ `valid_until` permet de créer des badges temporaires (ex : badge visiteur valable une journée).

## 11.4 Table `access_logs` — Historique des Accès

```sql
CREATE TABLE IF NOT EXISTS access_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    device_id   INT UNSIGNED,
    badge_uid   VARCHAR(20)     NOT NULL,
    badge_id    INT UNSIGNED,
    owner_name  VARCHAR(100),
    granted     TINYINT(1)      NOT NULL,
    reason      VARCHAR(255),
    source      ENUM('api','local_cache','unknown') NOT NULL DEFAULT 'api',
    ip_address  VARCHAR(45),
    created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_device    (device_id),
    INDEX idx_badge_uid (badge_uid),
    INDEX idx_granted   (granted),
    INDEX idx_created   (created_at),
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
    FOREIGN KEY (badge_id)  REFERENCES badges(id)  ON DELETE SET NULL
) ENGINE=InnoDB;
```

Le type `BIGINT UNSIGNED` pour l'ID autorise jusqu'à 18 quintillions d'entrées, suffisant pour des années d'utilisation intensive. Les index sur `badge_uid`, `granted` et `created_at` garantissent des requêtes rapides sur les filtres les plus fréquents.

## 11.5 Table `audit_log` — Traçabilité Admin

```sql
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id     INT UNSIGNED,
    action      VARCHAR(100)    NOT NULL,   -- "badge.create", "user.delete"
    target_type VARCHAR(50),
    target_id   INT UNSIGNED,
    old_value   JSON,                       -- État avant modification
    new_value   JSON,                       -- État après modification
    ip_address  VARCHAR(45),
    created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    ...
) ENGINE=InnoDB;
```

Cette table enregistre **toutes les actions administratives** (création/modification/suppression de badges et d'utilisateurs) avec les valeurs avant et après pour permettre un audit complet.

## 11.6 Vues SQL Utiles

```sql
-- Résumé quotidien des accès par coffre
CREATE OR REPLACE VIEW v_access_summary AS
SELECT
    DATE(al.created_at)      AS jour,
    d.name                   AS coffre,
    COUNT(*)                 AS total_tentatives,
    SUM(al.granted)          AS acces_autorises,
    SUM(1 - al.granted)      AS acces_refuses
FROM access_logs al
LEFT JOIN devices d ON d.id = al.device_id
GROUP BY jour, d.id;

-- Liste des badges actifs avec leurs permissions
CREATE OR REPLACE VIEW v_active_badges AS
SELECT
    b.uid, b.owner_name, u.username,
    b.valid_from, b.valid_until,
    GROUP_CONCAT(d.name SEPARATOR ', ') AS coffres_autorises
FROM badges b
LEFT JOIN users u ON u.id = b.user_id
LEFT JOIN badge_device_permissions bdp ON bdp.badge_id = b.id
LEFT JOIN devices d ON d.id = bdp.device_id
WHERE b.active = 1
  AND (b.valid_until IS NULL OR b.valid_until > NOW())
GROUP BY b.id;
```

---

# 12. Schéma Relationnel de la Base de Données

## 12.1 Diagramme Entité-Relation

```
┌──────────────┐         ┌──────────────────────────┐         ┌──────────────┐
│    users     │         │  badge_device_permissions │         │   devices    │
├──────────────┤         ├──────────────────────────┤         ├──────────────┤
│ id (PK)      │◄──┐     │ id (PK)                  │    ┌───►│ id (PK)      │
│ username     │   │     │ badge_id (FK) ────────────┼──┐ │   │ device_id    │
│ email        │   │     │ device_id (FK) ───────────┼──┼─┘   │ name         │
│ password_hash│   │     │ granted_by (FK) ──────────┼──┘     │ location     │
│ role         │   └─────┤                           │         │ api_token    │
│ active       │         └──────────────────────────┘         │ status       │
│ last_login   │                                               └──────┬───────┘
└──────┬───────┘                                                      │
       │                                                              │
       │ 1                                                            │ 1
       │                                                              │
       │ N                                                            │ N
┌──────▼───────┐                                             ┌───────▼──────┐
│    badges    │                                             │ access_logs  │
├──────────────┤                                             ├──────────────┤
│ id (PK)      │                                             │ id (PK)      │
│ uid (UNIQUE) │                                             │ device_id(FK)│
│ owner_name   │                                             │ badge_uid    │
│ user_id (FK) │                                             │ badge_id (FK)│
│ active       │                                             │ owner_name   │
│ valid_from   │                                             │ granted      │
│ valid_until  │                                             │ reason       │
└──────────────┘                                             │ source       │
                                                             │ ip_address   │
                                                             │ created_at   │
                                                             └──────────────┘
┌──────────────┐         ┌──────────────┐
│revoked_tokens│         │  audit_log   │
├──────────────┤         ├──────────────┤
│ id (PK)      │         │ id (PK)      │
│ jti (UNIQUE) │         │ user_id (FK) │
│ user_id (FK) │         │ action       │
│ revoked_at   │         │ target_type  │
│ expires_at   │         │ old_value    │
└──────────────┘         │ new_value    │
                         │ ip_address   │
                         └──────────────┘
```

## 12.2 Intégrité Référentielle

Les contraintes de clé étrangère garantissent la cohérence des données :

| Relation | Règle ON DELETE |
|----------|----------------|
| `badges.user_id` → `users.id` | SET NULL (badge reste même si user supprimé) |
| `badge_device_permissions.badge_id` → `badges.id` | CASCADE (suppression badge supprime permissions) |
| `access_logs.device_id` → `devices.id` | SET NULL (log reste même si device supprimé) |
| `revoked_tokens.user_id` → `users.id` | CASCADE |

---

# 13. API Backend — Architecture Express.js

## 13.1 Structure du Serveur

Le point d'entrée `backend/app.js` configure l'ensemble des middlewares Express dans un ordre précis :

```
Requête HTTP entrante
       ↓
[1] trust proxy           (Nginx en reverse proxy)
[2] helmet()              (Headers sécurité HTTP)
[3] cors()                (Origines autorisées)
[4] express.json()        (Parsing JSON, limite 10KB)
[5] morgan()              (Logging des requêtes)
[6] rateLimit() global    (100 req / 15 min)
[7] rateLimit() login     (10 req / 15 min sur /auth/login)
[8] Routes /api/*
[9] Handler 404
[10] Handler erreurs global
```

## 13.2 Configuration des Middlewares de Sécurité

```javascript
// Helmet — 8 headers de sécurité HTTP
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],       // Ressources locales uniquement
            scriptSrc:  ["'self'"],
            styleSrc:   ["'self'", "'unsafe-inline'"],
            imgSrc:     ["'self'", 'data:'],
        }
    },
    hsts: { maxAge: 31536000, includeSubDomains: true }, // HTTPS forcé 1 an
}));

// CORS — liste blanche d'origines
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:8080')
    .split(',').map(o => o.trim());

app.use(cors({
    origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        cb(new Error(`Origine CORS non autorisée : ${origin}`));
    },
    credentials: true,
}));

// Limite la taille des payloads JSON (protection DoS)
app.use(express.json({ limit: '10kb' }));
```

## 13.3 Pont MQTT (Backend Bridge)

Le backend s'abonne aux topics MQTT de l'ESP32 pour traiter les événements en temps réel :

```javascript
function startMqttBridge() {
    const mqttClient = mqtt.connect(cfg.MQTT_BROKER, {
        username:    cfg.MQTT_USER || undefined,
        password:    cfg.MQTT_PASS || undefined,
        clientId:    'coffre-backend-bridge',
        reconnectPeriod: 5000,
    });

    mqttClient.on('connect', () => {
        logger.info('[MQTT] Connecté au broker');
        mqttClient.subscribe(['coffre/logs', 'coffre/alerts'], { qos: 1 });
    });

    mqttClient.on('message', async (topic, message) => {
        const payload = JSON.parse(message.toString());

        if (topic === 'coffre/alerts' && payload.type === 'INTRUSION') {
            // Enregistrement en base de données
            await query(
                `INSERT INTO intrusion_events (device_id, type, detail, severity)
                 VALUES (?, ?, ?, 'high')`,
                [devices[0].id, payload.type, payload.detail]
            );
        }

        if (topic === 'coffre/logs') {
            // Mise à jour du last_seen du device
            await query(
                'UPDATE devices SET last_seen = NOW() WHERE device_id = ?',
                [payload.device_id]
            );
        }
    });
}
```

## 13.4 Endpoint Health Check

```javascript
app.get('/health', async (req, res) => {
    try {
        await query('SELECT 1');  // Test connexion DB
        res.json({ status: 'ok', db: 'ok', uptime: process.uptime() });
    } catch {
        res.status(503).json({ status: 'error', db: 'unreachable' });
    }
});
```

Cet endpoint est utilisé par Docker pour les health checks du conteneur.

---

# 14. API Backend — Authentification JWT

## 14.1 Processus de Connexion

```javascript
// POST /api/auth/login
router.post('/login', loginValidation, async (req, res) => {
    const { username, password } = req.body;

    const users = await query(
        'SELECT id, username, password_hash, role, active FROM users WHERE username = ?',
        [username]
    );

    // Anti-timing attack : même coût même si user inconnu
    if (!users.length) {
        await bcrypt.compare(password, '$2b$12$invalidhash...');
        return res.status(401).json({ error: 'Identifiants invalides' });
    }

    const user = users[0];
    const validPass = await bcrypt.compare(password, user.password_hash);

    if (!validPass || !user.active) {
        return res.status(401).json({ error: 'Identifiants invalides' });
    }

    // Génération du JWT avec ID unique (jti) pour révocation
    const jti   = uuidv4();
    const token = jwt.sign(
        { sub: user.id, username: user.username, role: user.role, jti },
        cfg.JWT_SECRET,
        { expiresIn: cfg.JWT_EXPIRES }  // 8 heures
    );

    res.json({ token, user: { id, username, email, role } });
});
```

**Mesures anti-attaque :**
- **Anti-énumération** : la réponse est identique que l'utilisateur existe ou non
- **Anti-timing** : bcrypt est toujours exécuté (coût constant)
- **Rate limiting** : maximum 10 tentatives en 15 minutes sur `/login`

## 14.2 Middleware de Vérification JWT

```javascript
async function requireAuth(req, res, next) {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Token manquant' });
    }

    const token = authHeader.slice(7);
    let payload;
    try {
        payload = jwt.verify(token, cfg.JWT_SECRET);
    } catch (err) {
        const msg = err.name === 'TokenExpiredError' ? 'Token expiré' : 'Token invalide';
        return res.status(401).json({ error: msg });
    }

    // Vérifier que le token n'est pas révoqué (blacklist)
    const revoked = await query(
        'SELECT id FROM revoked_tokens WHERE jti = ? AND expires_at > NOW()',
        [payload.jti]
    );
    if (revoked.length > 0) {
        return res.status(401).json({ error: 'Token révoqué' });
    }

    // Vérifier que l'utilisateur est toujours actif
    const users = await query(
        'SELECT id, username, role, active FROM users WHERE id = ?',
        [payload.sub]
    );
    if (!users.length || !users[0].active) {
        return res.status(401).json({ error: 'Compte inactif ou supprimé' });
    }

    req.user = users[0];
    next();
}
```

## 14.3 Système de Rôles

```javascript
const ROLE_LEVEL = { viewer: 1, operator: 2, admin: 3 };

function requireRole(...roles) {
    return (req, res, next) => {
        const userLevel = ROLE_LEVEL[req.user?.role] || 0;
        const minLevel  = Math.min(...roles.map(r => ROLE_LEVEL[r] || 99));
        if (userLevel < minLevel) {
            return res.status(403).json({ error: 'Permissions insuffisantes' });
        }
        next();
    };
}
```

**Exemple d'utilisation :**
```javascript
router.get('/', requireAuth, requireRole('operator'), handler);
// Un viewer (niveau 1) recevra 403 — opérateur (niveau 2) requis
```

## 14.4 Authentification Spéciale pour les Devices ESP32

Les devices ESP32 n'utilisent pas de JWT mais un token API statique haché en SHA-256 :

```javascript
async function requireDeviceToken(req, res, next) {
    const token = req.headers['authorization'].slice(7);

    // Hachage SHA-256 du token reçu
    const crypto = require('crypto');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    // Comparaison avec le hash stocké en base (jamais le token brut)
    const devices = await query(
        'SELECT id, device_id, name FROM devices WHERE api_token = ?',
        [tokenHash]
    );
    if (!devices.length) {
        return res.status(401).json({ error: 'Token device invalide' });
    }

    req.device = devices[0];
    next();
}
```

---

# 15. API Backend — Gestion des Badges RFID

## 15.1 Endpoint de Vérification (ESP32)

C'est le endpoint critique appelé par l'ESP32 à chaque passage de badge :

```
GET /api/badges/verify/:uid
Authorization: Bearer <API_TOKEN>
```

**Logique de vérification complète :**

```javascript
router.get('/verify/:uid', requireDeviceToken, async (req, res) => {
    const uid      = req.params.uid.toUpperCase();
    const deviceId = req.device.id;

    // Requête JOIN pour vérifier badge + permission d'accès au device
    const rows = await query(
        `SELECT b.id, b.uid, b.owner_name, b.active,
                b.valid_from, b.valid_until,
                bdp.id AS permission_id
         FROM badges b
         JOIN badge_device_permissions bdp
           ON bdp.badge_id = b.id AND bdp.device_id = ?
         WHERE b.uid = ?`,
        [deviceId, uid]
    );

    const now = new Date();
    let granted = false;
    let denyReason = 'Badge inconnu';

    if (rows.length > 0) {
        const badge = rows[0];
        if (!badge.active) {
            denyReason = 'Badge désactivé';
        } else if (badge.valid_until && new Date(badge.valid_until) < now) {
            denyReason = 'Badge expiré';
        } else if (new Date(badge.valid_from) > now) {
            denyReason = 'Badge pas encore valide';
        } else {
            granted = true;
        }
    }

    // Enregistrement automatique dans access_logs
    await query(
        `INSERT INTO access_logs
         (device_id, badge_uid, badge_id, owner_name, granted, reason, source, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, 'api', ?)`,
        [deviceId, uid, rows[0]?.id || null, ownerName, granted ? 1 : 0,
         granted ? 'Badge autorisé' : denyReason, req.ip]
    );

    res.json({ authorized: granted, owner: ownerName, reason: denyReason });
});
```

## 15.2 Création d'un Badge

```javascript
router.post('/', requireRole('admin'), createValidation, async (req, res) => {
    const { uid, owner_name, device_ids, user_id, valid_until } = req.body;

    // Transaction : badge + permissions + audit en une seule opération atomique
    await transaction(async (conn) => {
        // 1. Insertion du badge
        const [result] = await conn.execute(
            'INSERT INTO badges (uid, owner_name, user_id, valid_until) VALUES (?, ?, ?, ?)',
            [uid, owner_name, user_id || null, valid_until || null]
        );
        const badgeId = result.insertId;

        // 2. Association aux coffres autorisés
        for (const devId of device_ids) {
            await conn.execute(
                'INSERT INTO badge_device_permissions (badge_id, device_id, granted_by) VALUES (?, ?, ?)',
                [badgeId, devId, req.user.id]
            );
        }

        // 3. Traçabilité dans l'audit log
        await conn.execute(
            `INSERT INTO audit_log (user_id, action, target_type, target_id, new_value, ip_address)
             VALUES (?, 'badge.create', 'badge', ?, ?, ?)`,
            [req.user.id, badgeId, JSON.stringify({ uid, owner_name }), req.ip]
        );
    });

    res.status(201).json({ message: 'Badge créé avec succès' });
});
```

## 15.3 Validation des Entrées

```javascript
const createValidation = [
    body('uid').trim().toUpperCase()
        .matches(/^[0-9A-F]{8,20}$/)
        .withMessage('UID invalide (hex 8-20 chars)'),
    body('owner_name').trim().isLength({ min: 1, max: 100 }),
    body('device_ids').isArray({ min: 1 }),
    body('valid_until').optional().isISO8601(),
];
```

---

# 16. API Backend — Journaux et Statistiques

## 16.1 Endpoint des Statistiques du Dashboard

```javascript
// GET /api/logs/stats
router.get('/stats', requireAuth, requireRole('viewer'), async (req, res) => {
    // Accès du jour
    const [accessToday] = await query(
        `SELECT COUNT(*) AS total,
                SUM(granted) AS authorized,
                SUM(1-granted) AS denied
         FROM access_logs
         WHERE DATE(created_at) = CURDATE()`
    );

    // Alertes non traitées
    const [intrusionCount] = await query(
        'SELECT COUNT(*) AS total FROM intrusion_events WHERE acknowledged = 0'
    );

    // Statistiques par heure sur 24h
    const hourlyStats = await query(
        `SELECT HOUR(created_at) AS hour,
                SUM(granted) AS authorized,
                SUM(1-granted) AS denied
         FROM access_logs
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
         GROUP BY hour ORDER BY hour`
    );

    res.json({
        today: accessToday,
        pending_alerts: intrusionCount.total,
        recent_logs:   recentLogs,
        hourly_stats:  hourlyStats,
    });
});
```

## 16.2 Filtres sur l'Historique des Accès

L'endpoint `/api/logs/access` supporte plusieurs filtres combinables :

```
GET /api/logs/access?granted=true&from=2026-04-01&to=2026-04-20&badge_uid=BDF7&page=1&limit=50
```

**Filtres disponibles :**
- `granted` : `true` (autorisés) ou `false` (refusés)
- `device_id` : filtre par coffre
- `badge_uid` : recherche partielle sur l'UID
- `from` / `to` : plage de dates
- `page` / `limit` : pagination (max 500 par page)

## 16.3 Gestion des Alertes d'Intrusion

```javascript
// Niveaux de sévérité automatiques selon le type d'événement
const severity = type === 'DOOR_OPEN_LOCKED'    ? 'critical' :
                 type === 'VIBRATION_DETECTED'  ? 'high'     : 'medium';

// Acquittement d'une alerte (opérateur ou admin)
router.put('/intrusions/:id/ack', requireAuth, requireRole('operator'),
    async (req, res) => {
        await query(
            `UPDATE intrusion_events
             SET acknowledged = 1, ack_by = ?, ack_at = NOW()
             WHERE id = ?`,
            [req.user.id, req.params.id]
        );
        res.json({ message: 'Alerte acquittée' });
    }
);
```

---

# 17. Sécurité — Couches de Protection

## 17.1 Vue d'ensemble des Couches

Le système implémente une défense en profondeur (defense in depth) avec 5 couches de sécurité distinctes :

```
┌─────────────────────────────────────────────────────────┐
│  COUCHE 5 — Infrastructure                              │
│  Nginx reverse proxy · Docker réseau isolé              │
│  Utilisateur non-root dans conteneur Node.js            │
├─────────────────────────────────────────────────────────┤
│  COUCHE 4 — Base de données                             │
│  bcrypt rounds=12 · multipleStatements=false            │
│  Audit trail · Soft delete · Contraintes FK             │
├─────────────────────────────────────────────────────────┤
│  COUCHE 3 — MQTT                                        │
│  Auth obligatoire · ACL par topic                       │
│  allow_anonymous false                                  │
├─────────────────────────────────────────────────────────┤
│  COUCHE 2 — API Backend                                 │
│  JWT HS256 · Blacklist tokens · Rate limiting           │
│  Helmet.js · Validation inputs · CORS restrictif        │
│  Requêtes paramétrées (anti-injection SQL)              │
├─────────────────────────────────────────────────────────┤
│  COUCHE 1 — ESP32                                       │
│  Token API unique par device                            │
│  Fallback local contrôlé                                │
└─────────────────────────────────────────────────────────┘
```

## 17.2 Protection contre l'Injection SQL

Toutes les requêtes utilisent des prepared statements avec des placeholders `?` :

```javascript
// CORRECT — paramètre séparé de la requête
const rows = await query(
    'SELECT * FROM badges WHERE uid = ?',
    [uid]   // uid est toujours traité comme une donnée, jamais du SQL
);

// INTERDIT dans ce projet — vulnérable à l'injection SQL
// const rows = await query(`SELECT * FROM badges WHERE uid = '${uid}'`);
```

De plus, `multipleStatements: false` dans le pool MySQL empêche l'exécution de plusieurs instructions en une seule requête.

## 17.3 Hachage des Mots de Passe

```javascript
// Hachage à la création (bcrypt, 12 rounds ≈ 250ms)
const hash = await bcrypt.hash(password, cfg.BCRYPT_ROUNDS);

// Vérification à la connexion
const validPass = await bcrypt.compare(password, user.password_hash);
```

12 rounds bcrypt signifie 2¹² = 4096 itérations de hachage. Un attaquant avec un GPU haut de gamme ne peut tester qu'environ 10 000 mots de passe par seconde, rendant le brute force impraticable pour les mots de passe robustes.

## 17.4 Gestion des Tokens JWT

```
Connexion → JWT généré avec JTI unique (UUID v4)
                    ↓
          Token utilisé pendant 8h
                    ↓
     Déconnexion → JTI ajouté dans revoked_tokens
                    ↓
     Chaque requête → vérification contre la blacklist
```

Le champ `jti` (JWT ID) permet la révocation individuelle de tokens sans invalider tous les tokens d'un utilisateur.

## 17.5 Headers de Sécurité HTTP (Helmet.js)

| Header | Valeur | Protection |
|--------|--------|-----------|
| Content-Security-Policy | `default-src 'self'` | Empêche XSS via ressources externes |
| X-Frame-Options | DENY | Empêche le clickjacking |
| X-Content-Type-Options | nosniff | Empêche le MIME sniffing |
| Strict-Transport-Security | max-age=31536000 | Force HTTPS pendant 1 an |
| X-XSS-Protection | 1; mode=block | Protection XSS navigateur |
| Referrer-Policy | no-referrer | Pas de fuite d'URL |

## 17.6 Sécurité XSS dans le Frontend

Toutes les données affichées dans le DOM passent par la fonction `esc()` :

```javascript
function esc(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
```

Cela empêche l'injection de balises HTML malveillantes provenant de la base de données.

---

# 18. Broker MQTT Mosquitto

## 18.1 Configuration

```conf
# Sécurité — authentification obligatoire
allow_anonymous false
password_file /mosquitto/data/passwd

# Listeners
listener 1883          # MQTT standard
protocol mqtt

listener 9001          # WebSocket (pour dashboard web)
protocol websockets

# Persistance
persistence true
persistence_location /mosquitto/data/

# Journalisation complète
log_dest file /mosquitto/log/mosquitto.log
log_dest stdout
log_type error
log_type warning
log_type notice
log_type information
log_timestamp true
```

## 18.2 Utilisateurs et Droits

| Utilisateur | Topics autorisés | Droits |
|-------------|-----------------|--------|
| `esp32_coffre` | `coffre/logs`, `coffre/alerts` | Publish uniquement |
| `esp32_coffre` | `coffre/commands` | Subscribe uniquement |
| `backend_bridge` | `coffre/logs`, `coffre/alerts` | Subscribe uniquement |
| `backend_bridge` | `coffre/commands` | Publish uniquement |

## 18.3 Format des Messages MQTT

**Topic `coffre/logs` (ESP32 → Backend) :**
```json
{
  "device_id": "coffre-esp32-001",
  "uid":       "BDF7C52A",
  "owner":     "Jean Dupont",
  "granted":   true,
  "reason":    "Badge autorisé",
  "ts":        45231
}
```

**Topic `coffre/alerts` (ESP32 → Backend) :**
```json
{
  "device_id": "coffre-esp32-001",
  "type":      "VIBRATION_DETECTED",
  "detail":    "3 vibrations consécutives détectées",
  "ts":        67890
}
```

**Topic `coffre/commands` (Backend → ESP32) :**
```json
{ "cmd": "open" }
```

---

# 19. Interface Web Frontend

## 19.1 Architecture SPA

Le frontend est une Single Page Application (SPA) développée en HTML5 / CSS3 / JavaScript Vanilla, sans framework externe. La navigation entre les sections se fait sans rechargement de page.

```javascript
function navigateTo(page) {
    // Désactiver toutes les sections
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    // Activer la section cible
    document.getElementById(`page-${page}`).classList.add('active');

    // Charger les données correspondantes
    const loaders = {
        dashboard:  loadDashboard,
        access:     loadAccessLogs,
        intrusions: loadIntrusions,
        badges:     loadBadges,
        users:      loadUsers,
    };
    if (loaders[page]) loaders[page]();
}
```

## 19.2 Sections du Dashboard

**1. Dashboard temps réel**
- 4 indicateurs KPI (total accès, autorisés, refusés, alertes)
- Graphique canvas des accès par heure sur 24h (barres empilées rouge/vert)
- Tableau des 10 derniers accès
- Rafraîchissement automatique toutes les 30 secondes

**2. Historique des accès**
- Tableau paginé avec filtres (statut, dates, UID badge)
- Export CSV avec BOM UTF-8 pour compatibilité Excel

**3. Alertes d'intrusion**
- Tableau filtrable par statut (traitées/non traitées) et sévérité
- Bouton d'acquittement pour les opérateurs
- Lignes colorées en rouge pour les alertes critiques

**4. Gestion des badges**
- Liste de tous les badges avec statut
- Activation/désactivation en un clic
- Formulaire de création avec validation
- Suppression avec confirmation modale

**5. Gestion des utilisateurs** (admin uniquement)
- Liste des comptes avec rôle et dernière connexion
- Création avec validation complexité mot de passe
- Activation/désactivation / suppression

## 19.3 Client API (api.js)

```javascript
const API_BASE = '/api';

async function apiFetch(path, options = {}) {
    const token = sessionStorage.getItem('token');
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
    };

    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

    // Redirection automatique si token expiré (401)
    if (res.status === 401) {
        sessionStorage.clear();
        window.location.href = 'index.html';
        return;
    }
    return res;
}
```

## 19.4 Sécurité Frontend

- **Token stocké en sessionStorage** (pas localStorage) : effacé à la fermeture du navigateur
- **Échappement HTML systématique** via `esc()` sur toutes les données affichées
- **Redirection automatique** vers la page de login si token expiré (401)
- **Masquage des onglets** selon le rôle : l'onglet "Utilisateurs" est invisible pour les non-admin

## 19.5 Graphique des Accès par Heure

Le graphique est dessiné directement sur un `<canvas>` HTML5 sans bibliothèque externe :

```javascript
function renderHourlyChart(stats) {
    const canvas = document.getElementById('hourlyChart');
    const ctx    = canvas.getContext('2d');

    // Barres empilées : refusés (rouge) en bas, autorisés (vert) au-dessus
    hours.forEach(({ h, auth, denied }) => {
        const x = PAD + h * barW;

        // Barre rouge = accès refusés
        ctx.fillStyle = '#f87171';
        ctx.fillRect(x + 2, H - PAD - deniedH, barW - 4, deniedH);

        // Barre verte = accès autorisés (empilée au-dessus)
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(x + 2, H - PAD - deniedH - authH, barW - 4, authH);
    });
}
```

---

# 20. Infrastructure Docker

## 20.1 Stack Complète Docker Compose

Le fichier `docker/docker-compose.yml` orchestre 6 services dans un réseau isolé :

```yaml
version: "3.9"

networks:
  coffre_net:
    driver: bridge
    ipam:
      config:
        - subnet: 172.20.0.0/24  # Réseau privé dédié

services:
  mysql:        # Port exposé 3307:3306
  mosquitto:    # Ports 11883:1883 et 19001:9001
  backend:      # Port 3002:3000
  frontend:     # Port 8082:80
  grafana:      # Port 3003:3000
  phpmyadmin:   # Port 8083:80
```

## 20.2 Service MySQL

```yaml
mysql:
  image: mysql:8.0
  environment:
    MYSQL_ROOT_PASSWORD: ${MYSQL_ROOT_PASSWORD}
    MYSQL_DATABASE:      coffre_db
    MYSQL_USER:          coffre_user
    MYSQL_PASSWORD:      ${DB_PASSWORD}
  volumes:
    - mysql_data:/var/lib/mysql
    # Initialisation automatique au premier démarrage
    - ../database/schema.sql:/docker-entrypoint-initdb.d/01_schema.sql:ro
  healthcheck:
    test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]
    interval: 10s
    retries: 5
  command: >
    --character-set-server=utf8mb4
    --sql-mode=STRICT_TRANS_TABLES,...
```

Le script `schema.sql` est automatiquement exécuté lors du premier démarrage du conteneur grâce au dossier `/docker-entrypoint-initdb.d/`.

## 20.3 Service Backend avec Dépendances

```yaml
backend:
  build:
    context: ../backend
    dockerfile: Dockerfile
  depends_on:
    mysql:
      condition: service_healthy      # Attendre que MySQL réponde
    mosquitto:
      condition: service_started
  environment:
    NODE_ENV:    production
    DB_HOST:     mysql                # Nom DNS Docker interne
    MQTT_BROKER: mqtt://mosquitto:1883
    JWT_SECRET:  ${JWT_SECRET}
  healthcheck:
    test: ["CMD", "wget", "-qO-", "http://localhost:3000/health"]
    interval: 30s
    retries: 3
```

La condition `service_healthy` sur MySQL garantit que le backend ne démarre pas avant que la base de données soit prête à accepter des connexions.

## 20.4 Dockerfile du Backend

```dockerfile
FROM node:18-alpine

# Utilisateur non-root pour la sécurité
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production    # Installation propre sans devDependencies

COPY . .
RUN chown -R appuser:appgroup /app

USER appuser    # Ne jamais exécuter en root

EXPOSE 3000
CMD ["node", "app.js"]
```

## 20.5 Volumes Persistants

```yaml
volumes:
  mysql_data:       # Données MySQL (persisté entre redémarrages)
  mosquitto_data:   # Messages MQTT persistants
  mosquitto_log:    # Logs Mosquitto
  grafana_data:     # Configuration et dashboards Grafana
  logs_data:        # Logs applicatifs Node.js
```

---

# 21. Surveillance avec Grafana

## 21.1 Configuration de la Source de Données

Grafana se connecte directement à MySQL pour ses requêtes :

```yaml
# grafana/provisioning/datasources/mysql.yml
apiVersion: 1
datasources:
  - name: MySQL-CoffreFfort
    type: mysql
    url: mysql:3306
    database: coffre_db
    user: coffre_user
    secureJsonData:
      password: ${DB_PASSWORD}
```

## 21.2 Panels du Dashboard

Le dashboard Grafana comprend plusieurs visualisations :

| Panel | Type | Requête |
|-------|------|---------|
| Accès aujourd'hui | Stat | `SELECT COUNT(*) FROM access_logs WHERE DATE(created_at)=CURDATE()` |
| Taux de succès | Gauge | `SUM(granted)/COUNT(*)*100 FROM access_logs` |
| Accès par heure | Bar chart | `GROUP BY HOUR(created_at) last 24h` |
| Alertes non traitées | Stat | `COUNT(*) FROM intrusion_events WHERE acknowledged=0` |
| Derniers accès | Table | Jointure access_logs + devices |

## 21.3 Accès

- URL : `http://localhost:3003`
- Identifiants par défaut : `admin` / `grafana_secret`

---

# 22. Flux Complet d'un Accès Autorisé

```
Utilisateur présente un badge RFID
           │
           ▼
    ESP32 — RC522 lit l'UID (ex: "BDF7C52A")
           │
           ▼
    Wi-Fi connecté ?
    ┌──Oui──┤
    │       └── Non → vérifyBadgeLocal() → UID en cache NVS ?
    │                      │                     │
    │                      │ Oui                 │ Non
    │                      ▼                     ▼
    │              granted=true            granted=false
    ▼
    HTTP GET /api/badges/verify/BDF7C52A
    Authorization: Bearer <API_TOKEN>
           │
           ▼
    Backend vérifie token SHA-256 → device trouvé
           │
           ▼
    SQL : SELECT badge + permission pour ce device
           │
           ▼
    Badge actif + non expiré + permission existe ?
    ┌─── Oui ──────────────────────────────────────┐
    │                                               │
    ▼                                               ▼
    granted=true                              granted=false
    ownerName="Jean Dupont"                   denyReason="Badge inconnu"
    cacheAuthorizedBadge(uid)                 (pas de cache)
           │
           ▼
    INSERT INTO access_logs (granted=1, reason="Badge autorisé", source="api")
           │
           ▼
    Réponse JSON : {"authorized": true, "owner": "Jean Dupont"}
           │
           ▼
    ESP32 reçoit la réponse
           │
           ▼
    LED verte × 2 + 1 bip buzzer
           │
           ▼
    coffreServo.write(90°) → Coffre ouvert
           │
           ▼
    publishLog() → MQTT coffre/logs
           │
           ▼
    Backend met à jour devices.last_seen
           │
           ▼
    [5 secondes plus tard]
    coffreServo.write(0°) → Coffre fermé automatiquement
           │
           ▼
    Dashboard web se rafraîchit (30s) → nouveau log visible
```

---

# 23. Flux Complet d'un Accès Refusé

```
Badge non autorisé présenté
           │
           ▼
    ESP32 — RC522 lit l'UID (ex: "DEADBEEF")
           │
           ▼
    HTTP GET /api/badges/verify/DEADBEEF
           │
           ▼
    SQL : aucun résultat (badge inconnu ou sans permission)
           │
           ▼
    granted=false, denyReason="Badge inconnu"
           │
           ▼
    INSERT INTO access_logs (granted=0, reason="Badge inconnu")
           │
           ▼
    Réponse : {"authorized": false, "owner": null}
           │
           ▼
    verifyBadgeLocal() → pas en cache NVS non plus
           │
           ▼
    LED rouge × 3 + 3 bips buzzer
           │
           ▼
    Servo ne bouge PAS — coffre reste verrouillé
           │
           ▼
    publishLog() → MQTT coffre/logs (granted=false)
           │
           ▼
    Dashboard — compteur "Refusés" s'incrémente
```

---

# 24. Gestion des Pannes et Résilience

## 24.1 Perte de Connexion Wi-Fi

```
ESP32 détecte WiFi.status() != WL_CONNECTED
           │
           ▼
    Tentative de reconnexion toutes les 5s (RECONNECT_DELAY)
           │
           ▼
    En attendant : vérification uniquement via cache NVS local
           │
           ├─ Badge en cache → Accès accordé
           └─ Badge inconnu → Refus (sécurité)
```

**Conséquences :**
- Les badges récemment révoqués restent valides dans le cache
- Les nouveaux badges non encore vus ne peuvent pas s'authentifier
- Tous les accès en mode hors-ligne sont journalisés localement (MQTT échoue silencieusement)

## 24.2 Perte du Broker MQTT

Si Mosquitto est indisponible :
- La vérification des badges continue via l'API REST (non affectée)
- Les logs d'accès ne sont pas publiés sur MQTT (perte de la notification temps réel)
- Le backend continue de fonctionner (MQTT et HTTP sont indépendants)
- La reconnexion MQTT est automatique dès que le broker est à nouveau disponible

## 24.3 Perte de l'API Backend

Si le backend est hors ligne (HTTP timeout après 3s) :
```
verifyBadgeAPI() retourne false (code != 200)
           │
           ▼
    Fallback automatique sur verifyBadgeLocal()
           │
           ├─ Badge en cache → Accès accordé
           └─ Badge inconnu → Refus
```

## 24.4 Restart Automatique Docker

Tous les services Docker ont la politique `restart: unless-stopped`, garantissant un redémarrage automatique en cas de crash.

```yaml
mysql:
  restart: unless-stopped
mosquitto:
  restart: unless-stopped
backend:
  restart: unless-stopped
```

---

# 25. Guide de Déploiement

## 25.1 Prérequis

- Docker Engine 24+ et Docker Compose v2
- Arduino IDE 2.x avec support ESP32
- Git

## 25.2 Installation du Serveur Backend

```bash
# 1. Récupérer le projet
git clone <repo-url> coffre-ffort
cd coffre-ffort

# 2. Configurer les variables d'environnement
cp backend/.env.example backend/.env

# Éditer les valeurs critiques dans backend/.env :
# DB_PASSWORD=<mot_de_passe_fort>
# JWT_SECRET=<chaine_aleatoire_64_chars>
# MYSQL_ROOT_PASSWORD=<autre_mot_de_passe>
```

## 25.3 Configuration du Broker MQTT

```bash
# Créer les fichiers de mots de passe Mosquitto
docker run --rm eclipse-mosquitto:2 \
    mosquitto_passwd -c -b /tmp/passwd esp32_coffre <PASS_ESP32>

docker run --rm eclipse-mosquitto:2 \
    mosquitto_passwd -b /tmp/passwd backend_bridge <PASS_BACKEND>

# Copier dans le projet
cp /tmp/passwd docker/mosquitto_passwd
```

## 25.4 Démarrage de la Stack

```bash
cd docker
docker compose up -d

# Vérifier l'état des services
docker compose ps

# Vérifier les logs
docker compose logs -f backend

# Test de santé de l'API
curl http://localhost:3002/health
# Réponse attendue : {"status":"ok","db":"ok","uptime":...}
```

## 25.5 URLs d'Accès

| Service | URL | Identifiants |
|---------|-----|-------------|
| Dashboard Web | http://localhost:8082 | admin / Admin1234! |
| Grafana | http://localhost:3003 | admin / grafana_secret |
| phpMyAdmin | http://localhost:8083 | coffre_user / (DB_PASSWORD) |
| API REST | http://localhost:3002/api | (JWT token) |

## 25.6 Configuration et Flash de l'ESP32

**1. Installation des bibliothèques Arduino :**
- MFRC522 by GithubCommunity
- ESP32Servo by Kevin Harrington
- PubSubClient by Nick O'Leary
- ArduinoJson by Benoit Blanchon

**2. Configuration dans le firmware :**

```cpp
// esp32/coffre_rfid/coffre_rfid.ino — lignes à adapter
#define WIFI_SSID      "VOTRE_SSID"
#define WIFI_PASSWORD  "VOTRE_PASSWORD"
#define API_HOST       "IP_DU_SERVEUR"     // ex: 192.168.1.50
#define API_PORT       3002
#define API_TOKEN      "fd5a31468bf981d..."  // Token depuis la DB
#define MQTT_BROKER    "IP_DU_SERVEUR"
#define MQTT_PORT      11883
#define MQTT_PASS      "VOTRE_PASS_ESP32"
```

**3. Flash :**
- Brancher l'ESP32 en USB
- Sélectionner la carte : "ESP32 Dev Module"
- Vitesse : 115200 bauds
- Cliquer "Upload"

---

# 26. Tests et Scénarios de Validation

## 26.1 Tests Matériels

| Test | Action | Résultat Attendu |
|------|--------|-----------------|
| RC522 détecté | Boot ESP32 | Log `[RFID] RC522 OK` en série |
| Badge lisible | Présenter badge | Log `[RFID] Badge détecté : XXXXXXXX` |
| Servo ouverture | Badge autorisé | Servo tourne à 90°, LED verte |
| Servo fermeture | Attendre 5s | Servo revient à 0°, automatiquement |
| LED rouge | Badge refusé | 3 clignotements rouges + 3 bips |

## 26.2 Tests API

**Vérification badge autorisé :**
```bash
curl -X GET "http://localhost:3002/api/badges/verify/AABBCCDD" \
     -H "Authorization: Bearer fd5a31468bf981d..."
# Réponse : {"authorized":true,"owner":"Badge Admin Test"}
```

**Connexion admin :**
```bash
curl -X POST "http://localhost:3002/api/auth/login" \
     -H "Content-Type: application/json" \
     -d '{"username":"admin","password":"Admin1234!"}'
# Réponse : {"token":"eyJhbGc...","user":{...}}
```

**Consultation des logs :**
```bash
curl -X GET "http://localhost:3002/api/logs/access?granted=true&limit=10" \
     -H "Authorization: Bearer eyJhbGc..."
```

## 26.3 Tests de Sécurité

| Test | Action | Résultat Attendu |
|------|--------|-----------------|
| Injection SQL | `uid = "' OR '1'='1"` | Erreur validation (regex refuse) |
| Token expiré | Utiliser JWT périmé | HTTP 401 "Token expiré" |
| Brute force login | 11 tentatives en 15min | HTTP 429 après la 10ème |
| CORS | Requête depuis origine non autorisée | HTTP CORS error |
| Role insuffisant | Viewer sur `POST /badges` | HTTP 403 |

## 26.4 Tests de Résilience

| Scénario | Simulation | Comportement Attendu |
|----------|-----------|---------------------|
| Coupure Wi-Fi | `WiFi.disconnect()` | Fallback NVS local, reconnexion auto |
| Backend hors ligne | `docker stop coffre_backend` | Fallback NVS, timeout 3s |
| MQTT hors ligne | `docker stop coffre_mqtt` | Accès continue via HTTP uniquement |
| Redémarrage ESP32 | Coupure alimentation | Reconnexion automatique en < 15s |

---

# 27. Points d'Amélioration et Évolutions Futures

## 27.1 Améliorations Court Terme

**Sécurité ESP32 :**
- Stocker les credentials Wi-Fi et API token dans la NVS chiffrée plutôt qu'en dur dans le code source
- Implémenter les mises à jour OTA (Over-The-Air) sécurisées pour éviter les déploiements physiques

**Cache NVS :**
- Ajouter une date d'expiration au cache NVS (actuellement les badges cachés n'expirent jamais)
- Implémenter un mécanisme de purge du cache lors de la reconnexion

**MQTT :**
- Activer TLS/SSL sur le broker Mosquitto (certificats Let's Encrypt ou auto-signés)
- Utiliser QoS 1 pour les logs d'accès (garantit la livraison)

## 27.2 Fonctionnalités Futures

- **Plages horaires** : autoriser un badge seulement entre 8h et 18h
- **Authentification multi-facteurs** : badge + code PIN sur un clavier
- **Notification push/email** : alertes instantanées en cas d'intrusion
- **Application mobile** : contrôle et monitoring depuis smartphone
- **Badges temporaires** : QR code ou NFC pour les visiteurs
- **Biométrie** : ajout d'un module d'empreinte digitale en complément du badge

## 27.3 Améliorations Infrastructure

- Basculer de HTTP vers HTTPS (certificat TLS sur Nginx)
- Mettre en place une réplication MySQL pour la haute disponibilité
- Ajouter un système de backup automatique de la base de données
- Implémenter un reverse proxy avec authentification pour Grafana

---

# 28. Conclusion

## 28.1 Récapitulatif

Le projet Coffre-ffort est un système de contrôle d'accès IoT complet qui couvre toute la chaîne technique :

1. **Couche physique** : ESP32 + RC522 RFID + servomoteur MG996R — lecture des badges et actionnement mécanique
2. **Couche firmware** : logique de vérification avec fallback hors-ligne, communication sécurisée via HTTP et MQTT
3. **Couche données** : schéma MySQL normalisé avec traçabilité complète, vues analytiques, contraintes d'intégrité
4. **Couche API** : Express.js sécurisé avec JWT, rôles, rate limiting, validation stricte
5. **Couche présentation** : Dashboard SPA responsive avec graphiques, filtres, export CSV
6. **Couche supervision** : Grafana pour l'analyse des tendances et alertes
7. **Couche infrastructure** : Docker Compose pour un déploiement reproductible et isolé

## 28.2 Points Forts du Projet

- **Résilience** : le système continue de fonctionner même sans réseau grâce au cache NVS
- **Sécurité en profondeur** : 5 couches de protection indépendantes
- **Traçabilité** : chaque accès et chaque action administrative est enregistrée
- **Maintenabilité** : séparation claire des responsabilités, logs structurés, variables d'environnement externalisées
- **Extensibilité** : l'architecture multi-device (`badge_device_permissions`) permet de gérer plusieurs coffres depuis le même backend

## 28.3 Technologies Maîtrisées

Ce projet démontre la maîtrise de nombreuses technologies modernes de l'IoT et du développement web :
- Programmation embarquée C++ (Arduino/ESP32)
- Protocoles de communication (SPI, PWM, HTTP REST, MQTT)
- Backend Node.js sécurisé (Express, JWT, bcrypt)
- Bases de données relationnelles (MySQL, transactions, vues)
- Conteneurisation (Docker, Docker Compose)
- Supervision (Grafana, MySQL datasource)
- Sécurité applicative (OWASP Top 10, defense in depth)

---

# Annexe A — Référence des Endpoints API

## Authentification

| Méthode | Endpoint | Auth | Description |
|---------|----------|------|-------------|
| POST | `/api/auth/login` | Aucune | Connexion, retourne JWT |
| POST | `/api/auth/logout` | JWT | Révoque le token courant |
| GET | `/api/auth/me` | JWT | Infos de l'utilisateur connecté |

## Badges

| Méthode | Endpoint | Auth | Description |
|---------|----------|------|-------------|
| GET | `/api/badges/verify/:uid` | Token Device | Vérification badge (ESP32) |
| GET | `/api/badges` | JWT Operator | Liste des badges |
| POST | `/api/badges` | JWT Admin | Créer un badge |
| GET | `/api/badges/:id` | JWT Operator | Détail d'un badge |
| PUT | `/api/badges/:id` | JWT Admin | Modifier un badge |
| DELETE | `/api/badges/:id` | JWT Admin | Supprimer un badge |

## Logs et Statistiques

| Méthode | Endpoint | Auth | Description |
|---------|----------|------|-------------|
| GET | `/api/logs/stats` | JWT Viewer | Statistiques dashboard |
| GET | `/api/logs/access` | JWT Operator | Historique des accès |
| GET | `/api/logs/intrusions` | JWT Operator | Alertes d'intrusion |
| POST | `/api/logs/intrusions` | Token Device | Signaler intrusion (ESP32) |
| PUT | `/api/logs/intrusions/:id/ack` | JWT Operator | Acquitter une alerte |

## Utilisateurs

| Méthode | Endpoint | Auth | Description |
|---------|----------|------|-------------|
| GET | `/api/users` | JWT Admin | Liste utilisateurs |
| POST | `/api/users` | JWT Admin | Créer utilisateur |
| PUT | `/api/users/:id` | JWT Admin | Modifier utilisateur |
| DELETE | `/api/users/:id` | JWT Admin | Supprimer utilisateur |

---

# Annexe B — Variables d'Environnement

## Backend (`backend/.env`)

| Variable | Exemple | Description |
|----------|---------|-------------|
| `NODE_ENV` | `production` | Environnement d'exécution |
| `PORT` | `3000` | Port d'écoute du serveur |
| `DB_HOST` | `mysql` | Hôte MySQL (nom service Docker) |
| `DB_PORT` | `3306` | Port MySQL |
| `DB_USER` | `coffre_user` | Utilisateur MySQL |
| `DB_PASSWORD` | `secret` | Mot de passe MySQL **[REQUIS]** |
| `DB_NAME` | `coffre_db` | Nom de la base de données |
| `DB_POOL_MAX` | `10` | Connexions simultanées max |
| `JWT_SECRET` | `64+ chars` | Clé secrète JWT **[REQUIS]** |
| `JWT_EXPIRES` | `8h` | Durée de validité des tokens |
| `MQTT_BROKER` | `mqtt://mosquitto:1883` | URL du broker MQTT |
| `MQTT_USER` | `backend_bridge` | Utilisateur MQTT backend |
| `MQTT_PASS` | `secret` | Mot de passe MQTT backend |
| `CORS_ORIGINS` | `http://localhost:8082` | Origines autorisées CORS |
| `RATE_WINDOW_MS` | `900000` | Fenêtre rate limiting (15 min) |
| `RATE_MAX` | `100` | Requêtes max par fenêtre |
| `BCRYPT_ROUNDS` | `12` | Rounds de hachage bcrypt |

## Docker (`docker/.env`)

| Variable | Description |
|----------|-------------|
| `MYSQL_ROOT_PASSWORD` | Mot de passe root MySQL |
| `DB_PASSWORD` | Mot de passe utilisateur coffre_user |
| `JWT_SECRET` | Secret JWT (identique au backend/.env) |
| `MQTT_BACKEND_PASS` | Mot de passe MQTT du bridge backend |
| `GRAFANA_USER` | Admin Grafana (défaut: admin) |
| `GRAFANA_PASSWORD` | Mot de passe Grafana |

---

*Rapport généré automatiquement à partir du code source du projet Coffre-ffort — Avril 2026*
