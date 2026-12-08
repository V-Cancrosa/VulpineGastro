// Konta i role (punkt / menadżer / serwis). Panel widzi tylko serwis.
// Samo dodanie konta tutaj nadaje rolę w aplikacji; adres musi też przejść
// przez Cloudflare Access (lista e-maili w polityce aplikacji).

const ROLE_LABELS = { punkt: 'Punkt', menadzer: 'Menadżer', szef: 'Szef', serwis: 'Serwis', kierowca: 'Kierowca' };
const canManageAccounts = (user) => user?.role === 'serwis' || user?.role === 'szef';

function hideMainViews() {
  for (const selector of ['#pointView', '#managerView', '.tabs', '#syncAlert']) {
    document.querySelector(selector)?.classList.add('hidden');
  }
}

/** Ekran logowania (gdy serwer odpowie 401). */
export function showLogin() {
  hideMainViews();
  const view = document.querySelector('#loginView');
  const form = document.querySelector('#loginForm');
  const error = document.querySelector('#loginError');
  view.classList.remove('hidden');
  form.elements.login.focus();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          login: form.elements.login.value,
          password: form.elements.password.value,
          remember: form.elements.remember.checked,
        }),
      });
      const result = await readJson(response);
      if (!response.ok) {
        error.textContent = result.error || 'Nie udało się zalogować.';
        return;
      }
      window.location.reload();
    } catch {
      error.textContent = 'Brak połączenia z serwerem.';
    } finally {
      button.disabled = false;
    }
  });
}

/** Formularz zmiany hasła; `mandatory` = hasło tymczasowe, bez możliwości pominięcia. */
export function showPasswordChange(mandatory) {
  const view = document.querySelector('#passwordView');
  const form = document.querySelector('#passwordForm');
  const error = document.querySelector('#passwordError');
  const cancel = document.querySelector('#cancelPasswordButton');
  if (mandatory) {
    hideMainViews();
    document.querySelector('#passwordHint').textContent = 'Masz hasło tymczasowe. Ustaw własne (co najmniej 8 znaków), żeby przejść dalej.';
  } else {
    for (const selector of ['#pointView', '#managerView']) document.querySelector(selector)?.classList.add('hidden');
  }
  cancel.classList.toggle('hidden', mandatory);
  view.classList.remove('hidden');
  form.elements.current.focus();
  if (form.dataset.ready) return;
  form.dataset.ready = '1';
  cancel.addEventListener('click', () => window.location.reload());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    if (form.elements.password.value !== form.elements.repeat.value) {
      error.textContent = 'Nowe hasła nie są takie same.';
      return;
    }
    const response = await fetch('/api/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current: form.elements.current.value, password: form.elements.password.value }),
    });
    const result = await readJson(response);
    if (!response.ok) {
      error.textContent = result.error || 'Nie udało się zmienić hasła.';
      return;
    }
    window.location.reload();
  });
}

/** Przyciski „Zmień hasło” i „Wyloguj” w nagłówku. */
export function setUpSessionControls(config) {
  const user = config.user;
  const badge = document.querySelector('#userBadge');
  if (badge && user) {
    badge.textContent = `${user.role === 'kierowca' ? user.label : user.email} · ${roleLabel(user)}${user.role === 'punkt' ? ` ${config.locations[0]?.name ?? ''}` : ''}`;
    badge.classList.remove('hidden');
  }
  const viaSession = Boolean(user?.viaSession);
  const logout = document.querySelector('#logoutButton');
  const change = document.querySelector('#changePasswordButton');
  logout?.classList.toggle('hidden', !viaSession);
  change?.classList.toggle('hidden', !viaSession || user?.role === 'kierowca');
  logout?.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      window.location.reload();
    }
  });
  change?.addEventListener('click', () => showPasswordChange(false));
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

export function roleLabel(user) {
  return ROLE_LABELS[user?.role] ?? '';
}

/** Ustawia widok zależnie od roli zalogowanego konta. */
export function applyUserRole(config) {
  const user = config.user;
  const isPoint = user?.role === 'punkt';
  document.querySelector('.tab[data-tab="manager"]')?.classList.toggle('hidden', isPoint);
  const locationSelect = document.querySelector('#locationSelect');
  if (locationSelect) locationSelect.disabled = isPoint;
  document.querySelector('#accountsPanel')?.classList.toggle('hidden', !canManageAccounts(user));
}

export function setUpAccounts(config) {
  const panel = document.querySelector('#accountsPanel');
  if (!panel || !canManageAccounts(config.user)) return { refresh: async () => {} };
  const form = panel.querySelector('#accountForm');
  const body = panel.querySelector('#accountsBody');
  const notice = panel.querySelector('#accountsNotice');
  const locationName = (id) => config.locations.find((location) => location.id === id)?.name ?? id ?? '';

  for (const location of config.locations) {
    const option = node('option', '', location.name);
    option.value = location.id;
    form.elements.locationId.append(option);
  }
  const syncLocationField = () => {
    const isPoint = form.elements.role.value === 'punkt';
    form.elements.locationId.disabled = !isPoint;
    form.elements.locationId.required = isPoint;
  };
  form.elements.role.addEventListener('change', syncLocationField);
  syncLocationField();

  async function refresh() {
    const response = await fetch('/api/users');
    const result = await readJson(response);
    if (!response.ok) {
      notice.textContent = result.error || `Nie udało się pobrać kont (${response.status}).`;
      return;
    }
    body.replaceChildren();
    for (const email of result.owners) {
      const row = document.createElement('tr');
      for (const text of [email, 'Serwis (właściciel)', '—', 'stały dostęp']) row.append(node('td', '', text));
      row.append(node('td'));
      body.append(row);
    }
    for (const user of result.users) {
      const row = document.createElement('tr');
      const password = !user.hasPassword ? 'bez hasła' : user.mustChange ? 'tymczasowe' : 'ustawione';
      for (const text of [user.email, roleLabel(user), user.role === 'punkt' ? locationName(user.locationId) : 'wszystkie', `${user.label || '—'} · hasło: ${password}`]) {
        row.append(node('td', '', text));
      }
      const actions = node('td');
      const edit = node('button', 'small-button', 'Edytuj');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        form.elements.email.value = user.email;
        form.elements.role.value = user.role;
        form.elements.locationId.value = user.locationId || config.locations[0]?.id || '';
        form.elements.label.value = user.label;
        form.elements.password.value = '';
        syncLocationField();
        form.elements.email.focus();
      });
      const remove = node('button', 'small-button', 'Usuń');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (remove.dataset.confirm !== '1') {
          remove.dataset.confirm = '1';
          remove.textContent = 'Na pewno?';
          return;
        }
        const response = await fetch(`/api/users/${encodeURIComponent(user.email)}`, { method: 'DELETE' });
        const result = await readJson(response);
        notice.textContent = response.ok ? `Usunięto konto ${user.email}.` : result.error || 'Nie udało się usunąć konta.';
        await refresh();
      });
      actions.append(edit, remove);
      row.append(actions);
      body.append(row);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = form.elements.email.value.trim().toLowerCase();
    const response = await fetch(`/api/users/${encodeURIComponent(email)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: form.elements.role.value,
        locationId: form.elements.locationId.value,
        label: form.elements.label.value,
        password: form.elements.password.value,
      }),
    });
    const result = await readJson(response);
    if (!response.ok) {
      notice.textContent = result.error || 'Nie udało się zapisać konta.';
      return;
    }
    notice.textContent = form.elements.password.value
      ? `Zapisano ${email}. Hasło tymczasowe trzeba zmienić przy pierwszym logowaniu.`
      : `Zapisano ${email}.`;
    form.reset();
    syncLocationField();
    await refresh();
  });

  return { refresh };
}
