-- ════════════════════════════════════════════════════════════════
--  COFFRE-FFORT — Schéma MySQL complet
--  Exécuter : mysql -u root -p < schema.sql
-- ════════════════════════════════════════════════════════════════

CREATE DATABASE IF NOT EXISTS coffre_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE coffre_db;

-- ──────────────────────────────────────────────────────────────
--  TABLE : users
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id            INT UNSIGNED      NOT NULL AUTO_INCREMENT,
    username      VARCHAR(50)       NOT NULL UNIQUE,
    email         VARCHAR(100)      NOT NULL UNIQUE,
    password_hash VARCHAR(255)      NOT NULL,         -- bcrypt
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

-- ──────────────────────────────────────────────────────────────
--  TABLE : devices  (coffres physiques)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS devices (
    id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    device_id   VARCHAR(50)   NOT NULL UNIQUE,  -- ex : "coffre-esp32-001"
    name        VARCHAR(100)  NOT NULL,
    location    VARCHAR(200),
    api_token   VARCHAR(128)  NOT NULL,          -- hash SHA-256 du token
    last_seen   DATETIME,
    status      ENUM('online','offline','alarm') NOT NULL DEFAULT 'offline',
    created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE INDEX idx_device_id (device_id)
) ENGINE=InnoDB;

-- ──────────────────────────────────────────────────────────────
--  TABLE : badges  (cartes RFID)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS badges (
    id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    uid         VARCHAR(20)   NOT NULL UNIQUE,  -- UID hex du badge
    owner_name  VARCHAR(100)  NOT NULL,
    user_id     INT UNSIGNED,
    active      TINYINT(1)    NOT NULL DEFAULT 1,
    valid_from  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    valid_until DATETIME,                        -- NULL = illimité
    created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE INDEX idx_uid (uid),
    FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ──────────────────────────────────────────────────────────────
--  TABLE : badge_device_permissions  (quel badge accède à quel coffre)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS badge_device_permissions (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    badge_id   INT UNSIGNED NOT NULL,
    device_id  INT UNSIGNED NOT NULL,
    granted_by INT UNSIGNED,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_badge_device (badge_id, device_id),
    FOREIGN KEY (badge_id)   REFERENCES badges(id)  ON DELETE CASCADE,
    FOREIGN KEY (device_id)  REFERENCES devices(id) ON DELETE CASCADE,
    FOREIGN KEY (granted_by) REFERENCES users(id)   ON DELETE SET NULL
) ENGINE=InnoDB;

-- ──────────────────────────────────────────────────────────────
--  TABLE : access_logs  (historique des passages)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS access_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    device_id   INT UNSIGNED,
    badge_uid   VARCHAR(20)     NOT NULL,
    badge_id    INT UNSIGNED,
    owner_name  VARCHAR(100),
    granted     TINYINT(1)      NOT NULL,
    reason      VARCHAR(255),                    -- "Badge autorisé", "Badge refusé", etc.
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

-- ──────────────────────────────────────────────────────────────
--  TABLE : intrusion_events  (alertes capteurs)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS intrusion_events (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    device_id   INT UNSIGNED,
    type        ENUM('DOOR_OPEN_LOCKED','VIBRATION_DETECTED',
                     'REMOTE_CMD','UNKNOWN') NOT NULL,
    detail      VARCHAR(255),
    severity    ENUM('low','medium','high','critical')
                NOT NULL DEFAULT 'high',
    acknowledged TINYINT(1)     NOT NULL DEFAULT 0,
    ack_by      INT UNSIGNED,
    ack_at      DATETIME,
    created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_device   (device_id),
    INDEX idx_type     (type),
    INDEX idx_severity (severity),
    INDEX idx_created  (created_at),
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
    FOREIGN KEY (ack_by)    REFERENCES users(id)   ON DELETE SET NULL
) ENGINE=InnoDB;

-- ──────────────────────────────────────────────────────────────
--  TABLE : sessions  (tokens JWT révoqués — blacklist)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS revoked_tokens (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    jti        VARCHAR(64)     NOT NULL UNIQUE,  -- JWT ID
    user_id    INT UNSIGNED,
    revoked_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME        NOT NULL,
    PRIMARY KEY (id),
    INDEX idx_jti (jti),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ──────────────────────────────────────────────────────────────
--  TABLE : audit_log  (traçabilité des actions admin)
-- ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id     INT UNSIGNED,
    action      VARCHAR(100)    NOT NULL,        -- ex : "badge.create", "user.delete"
    target_type VARCHAR(50),
    target_id   INT UNSIGNED,
    old_value   JSON,
    new_value   JSON,
    ip_address  VARCHAR(45),
    created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_user    (user_id),
    INDEX idx_action  (action),
    INDEX idx_created (created_at),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ════════════════════════════════════════════════════════════════
--  DONNÉES INITIALES
-- ════════════════════════════════════════════════════════════════

-- Administrateur par défaut : admin / Admin1234!
-- (bcrypt hash — à changer immédiatement en production)
INSERT INTO users (username, email, password_hash, role) VALUES
('admin', 'admin@coffre-ffort.local',
 '$2a$12$gjxsX2Gwv8./2Yz0BRFsqeCpYhylq9z2zMJD/Ng3r9QJ/zvKoq/qK',
 'admin');

-- Coffre de démonstration
INSERT INTO devices (device_id, name, location, api_token) VALUES
('coffre-esp32-001', 'Coffre Principal', 'Salle des serveurs',
 SHA2('fd5a31468bf981d778284922f9b53a7a69d2b947c3fe6fbd982cfddde2cd0a28', 256));

-- Badge de test
INSERT INTO badges (uid, owner_name, active) VALUES
('AABBCCDD', 'Badge Admin Test', 1),
('11223344', 'Badge Opérateur', 1);

-- Permissions
INSERT INTO badge_device_permissions (badge_id, device_id)
SELECT b.id, d.id FROM badges b, devices d
WHERE b.uid IN ('AABBCCDD','11223344')
  AND d.device_id = 'coffre-esp32-001';

-- ════════════════════════════════════════════════════════════════
--  VUES UTILES
-- ════════════════════════════════════════════════════════════════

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

CREATE OR REPLACE VIEW v_active_badges AS
SELECT
    b.uid,
    b.owner_name,
    u.username,
    b.valid_from,
    b.valid_until,
    GROUP_CONCAT(d.name SEPARATOR ', ') AS coffres_autorises
FROM badges b
LEFT JOIN users u ON u.id = b.user_id
LEFT JOIN badge_device_permissions bdp ON bdp.badge_id = b.id
LEFT JOIN devices d ON d.id = bdp.device_id
WHERE b.active = 1
  AND (b.valid_until IS NULL OR b.valid_until > NOW())
GROUP BY b.id;
