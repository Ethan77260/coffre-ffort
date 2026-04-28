/**
 * Client API — wrapper fetch avec gestion du token JWT
 */
const API_BASE = '/api';

async function apiFetch(path, options = {}) {
    const token = sessionStorage.getItem('token');
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
    };

    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

    // Redirection si token expiré
    if (res.status === 401) {
        sessionStorage.clear();
        window.location.href = 'index.html';
        return;
    }

    return res;
}

const API = {
    // Auth
    login:    (u, p)  => apiFetch('/auth/login',  { method: 'POST', body: JSON.stringify({ username: u, password: p }) }),
    logout:             () => apiFetch('/auth/logout', { method: 'POST' }),
    me:                 () => apiFetch('/auth/me'),

    // Stats dashboard
    stats:              () => apiFetch('/logs/stats'),

    // Accès
    getAccessLogs: (params) => apiFetch('/logs/access?' + new URLSearchParams(params)),
    getIntrusions: (params) => apiFetch('/logs/intrusions?' + new URLSearchParams(params)),
    ackIntrusion:   (id)   => apiFetch(`/logs/intrusions/${id}/ack`, { method: 'PUT' }),

    // Badges
    getBadges:          () => apiFetch('/badges'),
    createBadge:  (data)   => apiFetch('/badges', { method: 'POST', body: JSON.stringify(data) }),
    updateBadge: (id, data) => apiFetch(`/badges/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteBadge:   (id)    => apiFetch(`/badges/${id}`, { method: 'DELETE' }),

    // Utilisateurs
    getUsers:           () => apiFetch('/users'),
    createUser:   (data)   => apiFetch('/users', { method: 'POST', body: JSON.stringify(data) }),
    updateUser: (id, data)  => apiFetch(`/users/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteUser:    (id)     => apiFetch(`/users/${id}`, { method: 'DELETE' }),
};
