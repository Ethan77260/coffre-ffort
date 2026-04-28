# Tests — Coffre-ffort

## 1. Tests unitaires backend (Jest + Supertest)

### Fichier : `backend/tests/auth.test.js`

```js
const request = require('supertest');
const app     = require('../app');

describe('POST /api/auth/login', () => {
    it('retourne un token avec identifiants valides', async () => {
        const res = await request(app)
            .post('/api/auth/login')
            .send({ username: 'admin', password: 'Admin1234!' });
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('token');
    });

    it('retourne 401 avec mauvais mot de passe', async () => {
        const res = await request(app)
            .post('/api/auth/login')
            .send({ username: 'admin', password: 'mauvais' });
        expect(res.status).toBe(401);
    });

    it('retourne 401 avec utilisateur inconnu', async () => {
        const res = await request(app)
            .post('/api/auth/login')
            .send({ username: 'hacker', password: 'password' });
        expect(res.status).toBe(401);
    });

    it('bloque après trop de tentatives (rate limit)', async () => {
        for (let i = 0; i < 11; i++) {
            await request(app).post('/api/auth/login')
                .send({ username: 'x', password: 'x' });
        }
        const res = await request(app)
            .post('/api/auth/login')
            .send({ username: 'admin', password: 'Admin1234!' });
        expect(res.status).toBe(429);
    });
});

describe('GET /api/auth/me', () => {
    let token;
    beforeAll(async () => {
        const res = await request(app)
            .post('/api/auth/login')
            .send({ username: 'admin', password: 'Admin1234!' });
        token = res.body.token;
    });

    it('retourne le profil avec token valide', async () => {
        const res = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(200);
        expect(res.body.username).toBe('admin');
    });

    it('retourne 401 sans token', async () => {
        const res = await request(app).get('/api/auth/me');
        expect(res.status).toBe(401);
    });

    it('retourne 401 avec token falsifié', async () => {
        const res = await request(app)
            .get('/api/auth/me')
            .set('Authorization', 'Bearer faux.token.jwt');
        expect(res.status).toBe(401);
    });
});
```

### Fichier : `backend/tests/badges.test.js`

```js
describe('GET /api/badges/verify/:uid', () => {
    const DEVICE_TOKEN = process.env.TEST_DEVICE_TOKEN;

    it('autorise un badge valide', async () => {
        const res = await request(app)
            .get('/api/badges/verify/AABBCCDD')
            .set('Authorization', `Bearer ${DEVICE_TOKEN}`);
        expect(res.status).toBe(200);
        expect(res.body.authorized).toBe(true);
    });

    it('refuse un badge inconnu', async () => {
        const res = await request(app)
            .get('/api/badges/verify/DEADBEEF')
            .set('Authorization', `Bearer ${DEVICE_TOKEN}`);
        expect(res.status).toBe(200);
        expect(res.body.authorized).toBe(false);
    });

    it('refuse sans token device', async () => {
        const res = await request(app).get('/api/badges/verify/AABBCCDD');
        expect(res.status).toBe(401);
    });

    it('enregistre le log d\'accès en base', async () => {
        await request(app)
            .get('/api/badges/verify/AABBCCDD')
            .set('Authorization', `Bearer ${DEVICE_TOKEN}`);
        // Vérifier en base
        const { query } = require('../db/connection');
        const logs = await query(
            'SELECT * FROM access_logs WHERE badge_uid = ? ORDER BY id DESC LIMIT 1',
            ['AABBCCDD']
        );
        expect(logs.length).toBeGreaterThan(0);
        expect(logs[0].granted).toBe(1);
    });
});
```

---

## 2. Scénarios de test fonctionnels

### Scénario A — Accès normal autorisé
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | Badge valide présenté au lecteur | LED verte clignote 2x |
| 2 | ESP32 appelle `/api/badges/verify/AABBCCDD` | Réponse `authorized: true` |
| 3 | Servomoteur s'ouvre à 90° | Coffre ouvert |
| 4 | Après 5s sans action | Servomoteur se referme à 0° |
| 5 | Log enregistré en base | `access_logs` contient une entrée `granted=1` |
| 6 | Dashboard mis à jour | KPI "Accès autorisés" +1 |

### Scénario B — Badge refusé
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | Badge inconnu présenté | API retourne `authorized: false` |
| 2 | Fallback cache local | Badge absent du NVS → refus |
| 3 | LED rouge clignote 3x + buzzer | Signal visuel et sonore |
| 4 | Servomoteur ne bouge pas | Coffre reste fermé |
| 5 | Log `granted=0` enregistré | `access_logs.reason = "Badge refusé"` |

### Scénario C — Panne Wi-Fi / fallback local
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | Couper le Wi-Fi | ESP32 détecte `WiFi.status() != WL_CONNECTED` |
| 2 | Badge précédemment autorisé présenté | Cache NVS trouvé → accès accordé |
| 3 | Badge jamais vu présenté | Cache NVS absent → refus |
| 4 | Wi-Fi rétabli | Reconnexion automatique < 5s |
| 5 | Synchronisation reprend | Prochains accès via API |

### Scénario D — Détection d'intrusion vibration
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | 3+ vibrations détectées en < 3s | `vibrationCount >= VIBRATION_THRESH` |
| 2 | Alarme déclenchée | LED rouge + buzzer 5x |
| 3 | Servomoteur forcé en position fermée | Sécurisation |
| 4 | Message MQTT publié sur `coffre/alerts` | `{"type":"INTRUSION","detail":"VIBRATION_DETECTED"}` |
| 5 | Backend insère en `intrusion_events` | `severity = 'high'` |
| 6 | Dashboard affiche badge alerte | `alertBadge` visible dans la nav |
| 7 | Opérateur acquitte l'alerte | `PUT /api/logs/intrusions/:id/ack` → 200 |

### Scénario E — Porte ouverte sans autorisation
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | Capteur magnétique déclenché (aimant retiré) | `digitalRead(MAGNETIC_PIN) == LOW` |
| 2 | Coffre en état `LOCKED` | Condition intrusion vraie |
| 3 | Alarme `DOOR_OPEN_LOCKED` | Alerte `severity = 'critical'` |
| 4 | Alerte visible dans Grafana | Panel "Alertes récentes" mis à jour |

### Scénario F — Commande distante MQTT
| Étape | Action | Résultat attendu |
|-------|--------|-----------------|
| 1 | Publier sur `coffre/commands` : `{"cmd":"open"}` | ESP32 reçoit via callback |
| 2 | Servomoteur s'ouvre | `openCoffre()` appelée |
| 3 | Publier `{"cmd":"close"}` | Servomoteur se referme |
| 4 | Publier `{"cmd":"alarm"}` | Alarme déclenchée |

---

## 3. Tests de sécurité

### Injection SQL
```bash
# Tentative d'injection dans le badge UID
curl -H "Authorization: Bearer $TOKEN" \
     "http://localhost:3000/api/badges/verify/'; DROP TABLE badges; --"
# Résultat attendu : 400 Bad Request (validation regex UID)
```

### Fuite de token
```bash
# Token expiré
curl -H "Authorization: Bearer eyJhbGc..." http://localhost:3000/api/auth/me
# Résultat attendu : 401 Token expiré
```

### Brute force login
```bash
# 11 tentatives rapides
for i in $(seq 1 11); do
  curl -s -X POST http://localhost:3000/api/auth/login \
       -H "Content-Type: application/json" \
       -d '{"username":"admin","password":"wrong"}' | jq .status
done
# Résultat attendu : status 429 après la 10e tentative
```

### Escalade de privilèges
```bash
# Viewer essaie de créer un badge
TOKEN=$(login_as_viewer)
curl -X POST http://localhost:3000/api/badges \
     -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"uid":"FFFF0000","owner_name":"Hacker","device_ids":[1]}'
# Résultat attendu : 403 Forbidden
```

### Headers sécurité HTTP
```bash
curl -I http://localhost:3000/health
# Attendus dans la réponse :
# X-Frame-Options: SAMEORIGIN
# X-Content-Type-Options: nosniff
# Content-Security-Policy: default-src 'self'
# Strict-Transport-Security: max-age=31536000
```

---

## 4. Tests de charge (Artillery)

```yaml
# artillery.yml
config:
  target: "http://localhost:3000"
  phases:
    - duration: 60
      arrivalRate: 10
      name: "Montée en charge"
    - duration: 120
      arrivalRate: 50
      name: "Charge soutenue"

scenarios:
  - name: "Vérification badge"
    flow:
      - post:
          url: "/api/auth/login"
          json:
            username: "admin"
            password: "Admin1234!"
          capture:
            - json: "$.token"
              as: "token"
      - get:
          url: "/api/badges/verify/AABBCCDD"
          headers:
            Authorization: "Bearer {{ token }}"
      - get:
          url: "/api/logs/stats"
          headers:
            Authorization: "Bearer {{ token }}"
```

Lancer : `npx artillery run artillery.yml`

Critères de succès :
- p95 < 200ms pour `/verify`
- 0% d'erreurs 5xx
- Taux de succès > 99.9%

---

## 5. Checklist déploiement

- [ ] Variables `.env` configurées (JWT_SECRET fort, mots de passe uniques)
- [ ] Certificat TLS en production (nginx + Let's Encrypt)
- [ ] Fichier `mosquitto_passwd` créé (`mosquitto_passwd -c passwd <user>`)
- [ ] Sauvegarde automatique MySQL configurée
- [ ] Monitoring Grafana opérationnel (toutes les panels chargent)
- [ ] Badge admin de test retiré de la BDD
- [ ] Rotation des logs configurée (logrotate)
- [ ] Accès direct au port 3000 bloqué par firewall (passer par nginx uniquement)
- [ ] Token API ESP32 changé (SHA-256 en base)
- [ ] Test d'intrusion manuel validé
