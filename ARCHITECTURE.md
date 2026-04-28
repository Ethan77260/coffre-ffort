# Coffre-ffort — Architecture complète

## Schéma général

```
┌─────────────────────────────────────────────────────────────────────┐
│                         RÉSEAU LOCAL (Wi-Fi sécurisé)               │
│                                                                       │
│   ┌─────────────────┐          ┌──────────────────────────────────┐  │
│   │   ESP32          │  HTTP    │         Backend Node.js          │  │
│   │                 │─────────►│         Port 3000                │  │
│   │  RC522 RFID     │  /verify  │                                  │  │
│   │  Servo MG996R   │          │  ┌─────────┐  ┌──────────────┐  │  │
│   │  Capteur mag.   │  MQTT    │  │ Auth JWT│  │ CRUD Badges  │  │  │
│   │  Capteur vibr.  │─────────►│  └─────────┘  └──────────────┘  │  │
│   │  LED + Buzzer   │          │  ┌─────────────────────────────┐ │  │
│   └─────────────────┘          │  │     Logs + Intrusions       │ │  │
│                                 │  └─────────────────────────────┘ │  │
│   ┌─────────────────┐           └────────────────┬─────────────────┘  │
│   │ Mosquitto MQTT  │◄──────────────────────────►│                    │
│   │   Broker        │                             │                    │
│   │   Port 1883     │                        ┌───▼──────────────────┐ │
│   └─────────────────┘                        │     MySQL 8.0        │ │
│                                               │  coffre_db           │ │
│   ┌─────────────────┐                        │  users               │ │
│   │  Interface Web  │  HTTP /api/            │  badges              │ │
│   │  (Nginx :8080)  │──────────────────────► │  access_logs         │ │
│   │                 │                         │  intrusion_events    │ │
│   │  Dashboard      │                         │  audit_log           │ │
│   │  Historique     │                         └──────────────────────┘ │
│   │  Alertes        │                                    │             │
│   └─────────────────┘                        ┌───────────▼──────────┐ │
│                                               │   Grafana :3001      │ │
│                                               │   Dashboards         │ │
│                                               │   Alerting           │ │
│                                               └──────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Composants matériels ESP32

| Composant | Broche | Rôle |
|-----------|--------|------|
| MFRC522 RFID | SPI (GPIO 18/19/23, SS:5, RST:22) | Lecture des badges Mifare |
| Servo MG996R | GPIO 13 (PWM) | Verrouillage/déverrouillage |
| Capteur magnétique | GPIO 34 | Détection ouverture porte |
| Capteur vibration | GPIO 35 | Détection choc/effraction |
| LED verte | GPIO 26 | Accès autorisé |
| LED rouge | GPIO 27 | Accès refusé / alarme |
| Buzzer actif | GPIO 14 | Signal sonore |

**Alimentation :** ESP32 via USB 5V ou régulateur 3.3V. Servo sur 5V séparé (courant suffisant).

---

## Flux de vérification badge

```
Badge RFID présente
       │
       ▼
Lecture UID RC522
       │
       ▼
Wi-Fi connecté ?
    │         │
   Oui        Non
    │          │
    ▼          ▼
API /verify  Cache NVS
    │          │
    ├─200 OK──►│
    │          │
    ▼          ▼
Autorisé ?  UID trouvé ?
    │              │
   Oui            Oui
    │              │
    ▼              ▼
openCoffre()   openCoffre()
+ cacheUID()
    │
    ▼
Log MQTT → Backend → MySQL
    │
    ▼
Dashboard mis à jour (30s)
```

---

## Sécurité — couches de protection

### 1. ESP32
- **Aucun credential en clair** dans le code (utiliser `Preferences.h` chiffré ou OTA sécurisé)
- **Token API unique** par device, stocké en SHA-256 en base
- **Fallback local** : seuls les badges déjà vus sont mis en cache
- **Anti-intrusion** : 3 vibrations ou capteur magnétique déclenche alarme + fermeture forcée

### 2. API Backend
- **JWT signé HS256** avec secret 64+ octets, expiration 8h
- **Blacklist tokens révoqués** en base (logout)
- **Rate limiting** : 100 req/15min global, 10 tentatives/15min sur /login
- **Helmet.js** : 8 headers sécurité HTTP (CSP, HSTS, X-Frame-Options, etc.)
- **Validation stricte** : express-validator sur tous les inputs
- **Requêtes paramétrées** : protection totale injection SQL (mysql2 placeholders `?`)
- **CORS restrictif** : whitelist d'origines explicites
- **Payload limité** à 10KB (protection DoS)
- **Utilisateur DB** sans privilèges root (GRANT SELECT, INSERT, UPDATE uniquement)

### 3. MQTT
- **Authentification obligatoire** (`allow_anonymous false`)
- **ACL par topic** (l'ESP32 ne peut écrire que sur `coffre/logs` et `coffre/alerts`)
- **TLS optionnel** (ajouter certificat au broker en production)

### 4. Base de données
- **Mots de passe bcrypt** rounds 12 (≈250ms/hash — résistant brute force)
- **`multipleStatements: false`** dans le pool MySQL
- **Audit trail complet** dans `audit_log` (qui a fait quoi et quand)
- **Soft delete** : désactivation plutôt que suppression (préserve l'historique)
- **Contraintes FK** : intégrité référentielle garantie

### 5. Infrastructure
- **Nginx reverse proxy** : le port 3000 n'est jamais exposé directement
- **Docker réseau interne** : `172.20.0.0/24` isolé
- **Utilisateur non-root** dans le conteneur Node.js
- **Health checks** Docker sur tous les services

---

## Structure des fichiers

```
coffre-ffort/
├── esp32/
│   └── coffre_rfid.ino          # Firmware complet ESP32
├── backend/
│   ├── app.js                   # Point d'entrée Express + MQTT bridge
│   ├── Dockerfile               # Image Node.js sécurisée
│   ├── package.json
│   ├── .env.example             # Template variables d'environnement
│   ├── config/
│   │   ├── env.js               # Configuration centralisée
│   │   └── logger.js            # Winston multi-transport
│   ├── db/
│   │   └── connection.js        # Pool MySQL + helpers query/transaction
│   ├── middleware/
│   │   └── auth.js              # JWT + rôles + token device
│   └── routes/
│       ├── auth.js              # Login / Logout / Me
│       ├── badges.js            # CRUD badges + verify (ESP32)
│       ├── logs.js              # Accès + intrusions + stats
│       └── users.js             # Gestion utilisateurs (admin)
├── database/
│   └── schema.sql               # Tables + vues + données initiales
├── frontend/
│   ├── index.html               # Page de connexion
│   ├── dashboard.html           # SPA dashboard
│   ├── css/style.css            # Thème dark navy
│   └── js/
│       ├── api.js               # Client fetch + gestion token
│       └── app.js               # Logique SPA
├── docker/
│   ├── docker-compose.yml       # Stack complète
│   ├── mosquitto.conf           # Broker MQTT
│   └── nginx.conf               # Reverse proxy
├── grafana/
│   └── provisioning/
│       ├── datasources/mysql.yml
│       └── dashboards/
│           ├── dashboard.yml
│           └── coffre_dashboard.json
└── tests/
    └── test_scenarios.md        # Scénarios + exemples Jest
```

---

## Démarrage rapide

```bash
# 1. Cloner et configurer
cp backend/.env.example backend/.env
# Éditer backend/.env avec vos valeurs

# 2. Créer les mots de passe MQTT
docker run --rm eclipse-mosquitto:2 mosquitto_passwd -c -b /tmp/passwd esp32_coffre <PASS>
docker run --rm eclipse-mosquitto:2 mosquitto_passwd -b /tmp/passwd backend_bridge <PASS>
cp /tmp/passwd docker/mosquitto_passwd

# 3. Démarrer la stack
cd docker
docker compose up -d

# 4. Vérifier
docker compose ps
curl http://localhost:3000/health

# 5. Accès
# Dashboard : http://localhost:8080
# Grafana   : http://localhost:3001  (admin / grafana_secret)
# API       : http://localhost:3000/api

# 6. Flasher l'ESP32
# Ouvrir esp32/coffre_rfid.ino dans Arduino IDE
# Configurer WIFI_SSID, WIFI_PASSWORD, API_HOST, API_TOKEN
# Flasher sur l'ESP32
```
