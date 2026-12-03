// Konta i role (punkt / menadżer / serwis). Panel widzi tylko serwis.
// Samo dodanie konta tutaj nadaje rolę w aplikacji; adres musi też przejść
// przez Cloudflare Access (lista e-maili w polityce aplikacji).

const ROLE_LABELS = { punkt: 'Punkt', menadzer: 'Menadżer', serwis: 'Serwis' };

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
  const badge = document.querySelector('#userBadge');
  if (badge) {
    badge.textContent = user ? `${user.email} · ${roleLabel(user)}${user.role === 'punkt' ? ` ${config.locations[0]?.name ?? ''}` : ''}` : '';
    badge.classList.toggle('hidden', !user);
  }
  const isPoint = user?.role === 'punkt';
  document.querySelector('.tab[data-tab="manager"]')?.classList.toggle('hidden', isPoint);
  const locationSelect = document.querySelector('#locationSelect');
  if (locationSelect) locationSelect.disabled = isPoint;
  document.querySelector('#accountsPanel')?.classList.toggle('hidden', user?.role !== 'serwis');
}

export function setUpAccounts(config) {
  const panel = document.querySelector('#accountsPanel');
  if (!panel || config.user?.role !== 'serwis') return { refresh: async () => {} };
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
      for (const text of [user.email, roleLabel(user), user.role === 'punkt' ? locationName(user.locationId) : 'wszystkie', user.label || '—']) {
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
      }),
    });
    const result = await readJson(response);
    if (!response.ok) {
      notice.textContent = result.error || 'Nie udało się zapisać konta.';
      return;
    }
    notice.textContent = `Zapisano ${email}. Pamiętaj: adres musi też być w polityce Cloudflare Access.`;
    form.reset();
    syncLocationField();
    await refresh();
  });

  return { refresh };
}
