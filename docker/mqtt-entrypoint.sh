#!/bin/sh
# Génère le fichier passwd MQTT depuis les variables d'environnement
# puis démarre Mosquitto

PASSWD_FILE="/mosquitto/data/passwd"

echo "[MQTT-INIT] Génération du fichier passwd..."

rm -f "$PASSWD_FILE"
touch "$PASSWD_FILE"
mosquitto_passwd -b "$PASSWD_FILE" "$MQTT_USER_ESP32"    "$MQTT_PASS_ESP32"
mosquitto_passwd -b "$PASSWD_FILE" "$MQTT_USER_BACKEND"  "$MQTT_PASS_BACKEND"
mosquitto_passwd -b "$PASSWD_FILE" "health_check"        "health"
chown mosquitto:mosquitto "$PASSWD_FILE"
chmod 0600 "$PASSWD_FILE"

echo "[MQTT-INIT] Fichier passwd créé. Démarrage de Mosquitto..."
exec mosquitto -c /mosquitto/config/mosquitto.conf
