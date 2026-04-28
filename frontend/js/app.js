/**
 * Application Dashboard Coffre-ffort
 * Navigation SPA + chargement des données par section
 */

// ── Vérification authentification ────────────────────────────
const currentUser = JSON.parse(sessionStorage.getItem('user') || 'null');
if (!currentUser) window.location.href = 'index.html';

// ── Init interface ────────────────────────────────────────────
document.getElementById('sidebarUser').textContent = currentUser.username;
document.getElementById('sidebarRole').textContent = currentUser.role;

// Masquer l'onglet utilisateurs si non admin
if (currentUser.role !== 'admin') {
    document.getElementById('usersNav').style.display = 'none';
}

// ── Navigation ────────────────────────────────────────────────
document.querySelectorAll('.nav-item[data-page]').forEach(link => {
    link.addEventListener('click', (e) => {
        e.preventDefault();
        navigateTo(link.dataset.page);
    });
});

function navigateTo(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

    const pageEl = document.getElementById(`page-${page}`);
    if (pageEl) pageEl.classList.add('active');
    const navEl = document.querySelector(`[data-page="${page}"]`);
    if (navEl) navEl.classList.add('active');

    // Charger les données de la page
    const loaders = {
        dashboard:  loadDashboard,
        access:     loadAccessLogs,
        intrusions: loadIntrusions,
        badges:     loadBadges,
        users:      loadUsers,
    };
    if (loaders[page]) loaders[page]();
}

// ── Déconnexion ───────────────────────────────────────────────
document.getElementById('logoutBtn').addEventListener('click', async () => {
    await API.logout();
    sessionStorage.clear();
    window.location.href = 'index.html';
});

// ═══════════════════════════════════════════════════════════════
//  DASHBOARD
// ═══════════════════════════════════════════════════════════════
let hourlyChart = null;

async function loadDashboard() {
    try {
        const res  = await API.stats();
        const data = await res.json();

        document.getElementById('kpiTotal').textContent  = data.today?.total     || 0;
        document.getElementById('kpiAuth').textContent   = data.today?.authorized || 0;
        document.getElementById('kpiDenied').textContent = data.today?.denied     || 0;
        document.getElementById('kpiAlerts').textContent = data.pending_alerts    || 0;

        // Badge alerte dans la nav
        const alertBadge = document.getElementById('alertBadge');
        if (data.pending_alerts > 0) {
            alertBadge.textContent     = data.pending_alerts;
            alertBadge.style.display   = 'inline';
        } else {
            alertBadge.style.display = 'none';
        }

        // Tableau des derniers accès
        renderRecentLogs(data.recent_logs || []);

        // Graphique horaire (simple SVG/Canvas sans lib externe)
        renderHourlyChart(data.hourly_stats || []);

    } catch (err) {
        showToast('Erreur chargement dashboard', 'error');
    }
}

function renderRecentLogs(logs) {
    const tbody = document.getElementById('recentBody');
    tbody.innerHTML = logs.map(log => `
        <tr>
            <td>${formatDate(log.created_at)}</td>
            <td><code>${log.badge_uid}</code></td>
            <td>${esc(log.owner_name || '—')}</td>
            <td>${esc(log.device || '—')}</td>
            <td><span class="badge ${log.granted ? 'badge-ok' : 'badge-err'}">
                ${log.granted ? 'Autorisé' : 'Refusé'}
            </span></td>
        </tr>
    `).join('') || '<tr><td colspan="5">Aucun accès enregistré.</td></tr>';
}

function renderHourlyChart(stats) {
    const canvas = document.getElementById('hourlyChart');
    const ctx    = canvas.getContext('2d');
    const W      = canvas.width  = canvas.parentElement.clientWidth - 40;
    const H      = canvas.height = 200;
    const PAD    = 40;

    ctx.clearRect(0, 0, W, H);

    if (!stats.length) {
        ctx.fillStyle = '#aaa';
        ctx.textAlign = 'center';
        ctx.fillText('Aucune donnée', W / 2, H / 2);
        return;
    }

    const hours = Array.from({ length: 24 }, (_, h) => {
        const s = stats.find(r => r.hour === h) || { authorized: 0, denied: 0 };
        return { h, auth: s.authorized, denied: s.denied };
    });

    const maxVal = Math.max(...hours.map(h => h.auth + h.denied), 1);
    const barW   = (W - PAD * 2) / 24;

    ctx.fillStyle = '#1a2a3a';
    ctx.fillRect(0, 0, W, H);

    hours.forEach(({ h, auth, denied }) => {
        const x       = PAD + h * barW;
        const authH   = ((auth)   / maxVal) * (H - PAD * 2);
        const deniedH = ((denied) / maxVal) * (H - PAD * 2);

        // Barres empilées
        ctx.fillStyle = '#f87171';
        ctx.fillRect(x + 2, H - PAD - deniedH, barW - 4, deniedH);

        ctx.fillStyle = '#4ade80';
        ctx.fillRect(x + 2, H - PAD - deniedH - authH, barW - 4, authH);

        // Label heure
        if (h % 3 === 0) {
            ctx.fillStyle    = '#888';
            ctx.font         = '10px monospace';
            ctx.textAlign    = 'center';
            ctx.fillText(`${h}h`, x + barW / 2, H - PAD + 12);
        }
    });

    // Légende
    ctx.fillStyle = '#4ade80'; ctx.fillRect(W - 120, 10, 12, 12);
    ctx.fillStyle = '#ccc';   ctx.fillText('Autorisés', W - 80, 21);
    ctx.fillStyle = '#f87171'; ctx.fillRect(W - 120, 28, 12, 12);
    ctx.fillStyle = '#ccc';   ctx.fillText('Refusés',   W - 80, 39);
}

// ═══════════════════════════════════════════════════════════════
//  HISTORIQUE ACCÈS
// ═══════════════════════════════════════════════════════════════
let accessPage = 1;

async function loadAccessLogs(page = 1) {
    accessPage = page;
    const params = {
        page,
        limit: 50,
        ...(document.getElementById('filterGranted').value !== ''
            ? { granted: document.getElementById('filterGranted').value } : {}),
        ...(document.getElementById('filterFrom').value
            ? { from: document.getElementById('filterFrom').value } : {}),
        ...(document.getElementById('filterTo').value
            ? { to: document.getElementById('filterTo').value } : {}),
        ...(document.getElementById('filterBadge').value
            ? { badge_uid: document.getElementById('filterBadge').value } : {}),
    };

    try {
        const res  = await API.getAccessLogs(params);
        const data = await res.json();

        document.getElementById('accessBody').innerHTML =
            (data.data || []).map(log => `
                <tr>
                    <td>${formatDate(log.created_at)}</td>
                    <td><code>${esc(log.badge_uid)}</code></td>
                    <td>${esc(log.owner_name || '—')}</td>
                    <td>${esc(log.device_name || '—')}</td>
                    <td><span class="badge ${log.granted ? 'badge-ok' : 'badge-err'}">
                        ${log.granted ? 'Autorisé' : 'Refusé'}
                    </span></td>
                    <td>${esc(log.reason || '—')}</td>
                    <td>${esc(log.source)}</td>
                </tr>
            `).join('') || '<tr><td colspan="7">Aucun résultat.</td></tr>';

        renderPagination('accessPagination', data.total, 50, page,
                         (p) => loadAccessLogs(p));

    } catch { showToast('Erreur chargement logs', 'error'); }
}

document.getElementById('applyFilter').addEventListener('click', () => loadAccessLogs(1));

document.getElementById('exportCsv').addEventListener('click', async () => {
    const res  = await API.getAccessLogs({ limit: 10000 });
    const data = await res.json();
    const rows = [
        ['Date', 'Badge UID', 'Propriétaire', 'Coffre', 'Résultat', 'Raison'],
        ...(data.data || []).map(l => [
            l.created_at, l.badge_uid, l.owner_name, l.device_name,
            l.granted ? 'Autorisé' : 'Refusé', l.reason
        ])
    ];
    downloadCsv(rows, 'coffre_access_logs.csv');
});

// ═══════════════════════════════════════════════════════════════
//  ALERTES INTRUSIONS
// ═══════════════════════════════════════════════════════════════
async function loadIntrusions(page = 1) {
    const params = {
        page,
        limit: 20,
        ...(document.getElementById('filterAck').value !== ''
            ? { acknowledged: document.getElementById('filterAck').value } : {}),
        ...(document.getElementById('filterSeverity').value
            ? { severity: document.getElementById('filterSeverity').value } : {}),
    };

    try {
        const res  = await API.getIntrusions(params);
        const data = await res.json();

        document.getElementById('intrusionBody').innerHTML =
            (data.data || []).map(ev => `
                <tr class="${ev.severity === 'critical' ? 'row-critical' : ''}">
                    <td>${formatDate(ev.created_at)}</td>
                    <td>${esc(ev.device_name || '—')}</td>
                    <td>${esc(ev.type)}</td>
                    <td>${esc(ev.detail || '—')}</td>
                    <td><span class="badge badge-sev-${ev.severity}">${ev.severity}</span></td>
                    <td>${ev.acknowledged
                        ? `<span class="badge badge-ok">Traité</span>`
                        : '<span class="badge badge-err">En attente</span>'}</td>
                    <td>${!ev.acknowledged
                        ? `<button class="btn btn-sm btn-secondary"
                                   onclick="ackEvent(${ev.id})">Acquitter</button>`
                        : '—'}</td>
                </tr>
            `).join('') || '<tr><td colspan="7">Aucune alerte.</td></tr>';

        renderPagination('intrusionPagination', data.total, 20, page,
                         (p) => loadIntrusions(p));
    } catch { showToast('Erreur chargement alertes', 'error'); }
}

async function ackEvent(id) {
    const res = await API.ackIntrusion(id);
    if (res.ok) {
        showToast('Alerte acquittée', 'success');
        loadIntrusions();
        loadDashboard();
    } else {
        showToast('Erreur', 'error');
    }
}

document.getElementById('applyIntrusionFilter').addEventListener('click', () => loadIntrusions(1));

// ═══════════════════════════════════════════════════════════════
//  BADGES
// ═══════════════════════════════════════════════════════════════
async function loadBadges() {
    try {
        const res  = await API.getBadges();
        const data = await res.json();

        document.getElementById('badgesBody').innerHTML =
            (data.data || []).map(b => `
                <tr>
                    <td><code>${esc(b.uid)}</code></td>
                    <td>${esc(b.owner_name)}</td>
                    <td>${esc(b.linked_user || '—')}</td>
                    <td>${b.valid_until ? formatDate(b.valid_until, true) : 'Illimité'}</td>
                    <td><span class="badge ${b.active ? 'badge-ok' : 'badge-neutral'}">
                        ${b.active ? 'Actif' : 'Inactif'}
                    </span></td>
                    <td>
                        <button class="btn btn-sm btn-secondary"
                                onclick="toggleBadge(${b.id}, ${b.active})">
                            ${b.active ? 'Désactiver' : 'Activer'}
                        </button>
                        ${currentUser.role === 'admin' ? `
                        <button class="btn btn-sm btn-secondary"
                                onclick="linkUserToBadge(${b.id}, ${b.linked_user_id || 'null'})">
                            Lier
                        </button>` : ''}
                        <button class="btn btn-sm btn-danger"
                                onclick="deleteBadge(${b.id}, '${esc(b.uid)}')">
                            Supprimer
                        </button>
                    </td>
                </tr>
            `).join('') || '<tr><td colspan="6">Aucun badge.</td></tr>';
    } catch { showToast('Erreur chargement badges', 'error'); }
}

async function toggleBadge(id, current) {
    const res = await API.updateBadge(id, { active: !current });
    if (res.ok) { showToast('Badge mis à jour', 'success'); loadBadges(); }
    else         showToast('Erreur', 'error');
}

function deleteBadge(id, uid) {
    openModal('Supprimer le badge', `
        <p>Confirmer la suppression du badge <strong>${esc(uid)}</strong> ?</p>
        <p style="color:#f87171;margin-top:8px">Cette action est irréversible.</p>
    `, async () => {
        const res = await API.deleteBadge(id);
        if (res.ok) {
            showToast('Badge supprimé', 'success');
            closeModal();
            loadBadges();
        } else {
            showToast('Erreur lors de la suppression', 'error');
        }
    });
}

async function linkUserToBadge(badgeId, currentUserId) {
    let users = [];
    try {
        const res = await API.getUsers();
        users = await res.json();
    } catch { showToast('Erreur chargement utilisateurs', 'error'); return; }

    const options = [
        `<option value="">— Aucun (délier) —</option>`,
        ...users.map(u =>
            `<option value="${u.id}" ${u.id === currentUserId ? 'selected' : ''}>${esc(u.username)}</option>`
        )
    ].join('');

    openModal('Lier un utilisateur au badge', `
        <div class="form-group">
            <label>Utilisateur</label>
            <select id="linkUserSelect"
                    style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
                ${options}
            </select>
        </div>
    `, async () => {
        const val = document.getElementById('linkUserSelect').value;
        const user_id = val === '' ? null : parseInt(val, 10);
        const res = await API.updateBadge(badgeId, { user_id });
        if (res.ok) {
            showToast('Badge mis à jour', 'success');
            closeModal();
            loadBadges();
        } else {
            const err = await res.json();
            showToast(err.error || 'Erreur', 'error');
        }
    });
}

// ═══════════════════════════════════════════════════════════════
//  UTILISATEURS
// ═══════════════════════════════════════════════════════════════
async function loadUsers() {
    if (currentUser.role !== 'admin') return;
    try {
        const res  = await API.getUsers();
        const data = await res.json();

        document.getElementById('usersBody').innerHTML =
            data.map(u => `
                <tr>
                    <td>${esc(u.username)}</td>
                    <td>${esc(u.email)}</td>
                    <td><span class="badge badge-role-${u.role}">${u.role}</span></td>
                    <td>${u.last_login ? formatDate(u.last_login) : '—'}</td>
                    <td><span class="badge ${u.active ? 'badge-ok' : 'badge-neutral'}">
                        ${u.active ? 'Actif' : 'Inactif'}
                    </span></td>
                    <td>
                        ${u.id !== currentUser.id ? `
                        <button class="btn btn-sm btn-secondary"
                                onclick="toggleUser(${u.id}, ${u.active})">
                            ${u.active ? 'Désactiver' : 'Activer'}
                        </button>
                        <button class="btn btn-sm btn-danger"
                                onclick="deleteUser(${u.id}, '${esc(u.username)}')">
                            Supprimer
                        </button>` : '—'}
                    </td>
                </tr>
            `).join('') || '<tr><td colspan="6">Aucun utilisateur.</td></tr>';
    } catch { showToast('Erreur chargement utilisateurs', 'error'); }
}

async function toggleUser(id, current) {
    const res = await API.updateUser(id, { active: !current });
    if (res.ok) { showToast('Utilisateur mis à jour', 'success'); loadUsers(); }
    else         showToast('Erreur', 'error');
}

function deleteUser(id, username) {
    openModal('Supprimer l\'utilisateur', `
        <p>Confirmer la suppression de <strong>${esc(username)}</strong> ?</p>
        <p style="color:#f87171;margin-top:8px">Cette action est irréversible.</p>
    `, async () => {
        const res = await API.deleteUser(id);
        if (res.ok) {
            showToast('Utilisateur supprimé', 'success');
            closeModal();
            loadUsers();
        } else {
            showToast('Erreur lors de la suppression', 'error');
        }
    });
}

// ═══════════════════════════════════════════════════════════════
//  UTILITAIRES
// ═══════════════════════════════════════════════════════════════
function esc(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatDate(iso, dateOnly = false) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (dateOnly) return d.toLocaleDateString('fr-FR');
    return d.toLocaleString('fr-FR', { hour12: false });
}

function renderPagination(containerId, total, limit, current, onPage) {
    const pages = Math.ceil(total / limit);
    const el    = document.getElementById(containerId);
    if (pages <= 1) { el.innerHTML = ''; return; }

    let html = '';
    for (let p = 1; p <= pages; p++) {
        html += `<button class="btn btn-sm ${p === current ? 'btn-primary' : 'btn-ghost'}"
                         onclick="(${onPage})(${p})">${p}</button>`;
    }
    el.innerHTML = html;
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast     = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

function downloadCsv(rows, filename) {
    const csv = rows.map(r =>
        r.map(c => `"${String(c || '').replace(/"/g, '""')}"`).join(',')
    ).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
}

// ═══════════════════════════════════════════════════════════════
//  MODALS
// ═══════════════════════════════════════════════════════════════
function openModal(title, bodyHtml, onConfirm) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modal').style.display = 'flex';

    const confirmBtn = document.getElementById('modalConfirm');
    const newBtn = confirmBtn.cloneNode(true);
    confirmBtn.parentNode.replaceChild(newBtn, confirmBtn);
    newBtn.id = 'modalConfirm';
    newBtn.addEventListener('click', onConfirm);
}

function closeModal() {
    document.getElementById('modal').style.display = 'none';
}

document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('modalCancel').addEventListener('click', closeModal);
document.getElementById('modalBackdrop').addEventListener('click', closeModal);

// ── Nouveau badge ────────────────────────────────────────────
document.getElementById('addBadgeBtn').addEventListener('click', () => {
    openModal('Nouveau badge', `
        <div class="form-group">
            <label>UID du badge (hex, ex: BDF7C52A)</label>
            <input type="text" id="newBadgeUid" placeholder="AABBCCDD" maxlength="20"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
        <div class="form-group" style="margin-top:12px">
            <label>Nom du propriétaire</label>
            <input type="text" id="newBadgeOwner" placeholder="Jean Dupont"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
        <div class="form-group" style="margin-top:12px">
            <label>Valide jusqu'au (optionnel)</label>
            <input type="date" id="newBadgeExpiry"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
    `, async () => {
        const uid        = document.getElementById('newBadgeUid').value.trim().toUpperCase();
        const owner_name = document.getElementById('newBadgeOwner').value.trim();
        const expiry     = document.getElementById('newBadgeExpiry').value;

        if (!uid || !owner_name) return showToast('UID et nom requis', 'error');
        if (!/^[0-9A-F]{8,20}$/.test(uid)) return showToast('UID invalide (hex 8-20 chars)', 'error');

        try {
            const res = await API.createBadge({
                uid,
                owner_name,
                device_ids: [1],
                valid_until: expiry || undefined
            });
            if (res.ok || res.status === 201) {
                showToast('Badge créé avec succès', 'success');
                closeModal();
                loadBadges();
            } else {
                const err = await res.json();
                showToast(err.error || err.errors?.[0]?.msg || 'Erreur', 'error');
            }
        } catch { showToast('Erreur réseau', 'error'); }
    });
});

// ── Nouvel utilisateur ───────────────────────────────────────
document.getElementById('addUserBtn').addEventListener('click', () => {
    openModal('Nouvel utilisateur', `
        <div class="form-group">
            <label>Identifiant</label>
            <input type="text" id="newUserName" placeholder="jean_dupont"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
        <div class="form-group" style="margin-top:12px">
            <label>Email</label>
            <input type="email" id="newUserEmail" placeholder="jean@example.com"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
        <div class="form-group" style="margin-top:12px">
            <label>Mot de passe (min 12 chars, maj+min+chiffre+symbole)</label>
            <input type="password" id="newUserPass"
                   style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
        </div>
        <div class="form-group" style="margin-top:12px">
            <label>Rôle</label>
            <select id="newUserRole"
                    style="width:100%;padding:8px;background:#1a2040;color:#fff;border:1px solid #334;border-radius:6px;margin-top:4px">
                <option value="viewer">Viewer</option>
                <option value="operator">Opérateur</option>
                <option value="admin">Administrateur</option>
            </select>
        </div>
    `, async () => {
        const username = document.getElementById('newUserName').value.trim();
        const email    = document.getElementById('newUserEmail').value.trim();
        const password = document.getElementById('newUserPass').value;
        const role     = document.getElementById('newUserRole').value;

        if (!username || !email || !password) return showToast('Tous les champs sont requis', 'error');

        try {
            const res = await API.createUser({ username, email, password, role });
            if (res.ok || res.status === 201) {
                showToast('Utilisateur créé', 'success');
                closeModal();
                loadUsers();
            } else {
                const err = await res.json();
                showToast(err.error || err.errors?.[0]?.msg || 'Erreur', 'error');
            }
        } catch { showToast('Erreur réseau', 'error'); }
    });
});

// ── Chargement initial + rafraîchissement automatique ─────────
loadDashboard();
setInterval(loadDashboard, 30000);  // Refresh toutes les 30 s
