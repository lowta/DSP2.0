import './styles.css';
import { loadContacts } from './services/contactStore.js';
import { combinedSearch } from './services/combinedSearch.js';
import { isAndroid, readToken, saveToken, forgetToken } from './services/tokenStorage.js';
import { config } from './config.js';
import { searchClients } from './services/clientApi.js';
import { namesToApiFilter, splitLocalFilterTerms } from './utils/normalizeSearch.js';
import { dedupeAndIndexRecords } from './utils/processRecords.js';
import { renderTableHead, createVirtualTable } from './ui/virtualTable.js';
import { setLoading, setStatus } from './ui/status.js';

const app = document.querySelector('#app');

app.innerHTML = `
  <main class="shell">
    <section class="search-panel" aria-labelledby="page-title">
      <div class="title-block">
        <p class="eyebrow">DSPTools2.0</p>
        <h1 id="page-title">Buscador de clientes</h1>
      </div>

      <form class="search-form" data-search-form>
        <label class="field field--wide">
          <span>Nombres</span>
          <textarea data-names-input rows="4"></textarea>
        </label>

        <label class="field">
          <span>Token</span>
          <input data-token-input type="password" autocomplete="off" placeholder="TOKEN" />
        </label>

        <button class="primary-button" data-search-button type="submit">
          <span class="button-text">Buscar</span>
          <span class="spinner" aria-hidden="true"></span>
        </button>
      </form>

      <div class="contact-actions"><button type="button" data-sync>Actualizar contactos</button><button type="button" data-forget>Olvidar token</button><a data-editor href="./agregar/">Agregar contactos</a><span data-sync-status role="status"></span></div>
      <div class="query-preview">
        <span>Filtro API</span>
        <code data-filter-preview>-</code>
      </div>

      <div data-status hidden></div>
    </section>

    <section class="results-panel" aria-label="Resultados">
      <div class="results-toolbar">
        <div class="metrics">
          <div>
            <span class="metric-label">Resultados</span>
            <strong data-total-count>0</strong>
          </div>
          <div>
            <span class="metric-label">Duplicados</span>
            <strong data-duplicate-count>0</strong>
          </div>
          <div>
            <span class="metric-label">Mostrando</span>
            <strong data-visible-count>0</strong>
          </div>
        </div>

        <div class="local-filters" aria-label="Filtros locales sobre resultados cargados">
          <label class="local-filter">
            <span>Nombre</span>
            <input data-local-filter="name" type="search" disabled />
          </label>
          <label class="local-filter">
            <span>Direccion</span>
            <input data-local-filter="address" type="search" disabled />
          </label>
          <label class="local-filter">
            <span>Ciudad</span>
            <input data-local-filter="city" type="search" disabled />
          </label>
        </div>
      </div>

      <div class="table-card">
        <div class="table-viewport" data-table-viewport>
          <div data-table-spacer></div>
          <table>
            <thead data-table-head></thead>
            <tbody data-table-body></tbody>
          </table>
        </div>
        <div class="empty-state" data-empty-state>
          <h2>Listo para buscar</h2>
          <p>Introduce un nombre</p>
        </div>
      </div>
    </section>
  </main>
`;

const elements = {
  form: app.querySelector('[data-search-form]'),
  namesInput: app.querySelector('[data-names-input]'),
  tokenInput: app.querySelector('[data-token-input]'),
  searchButton: app.querySelector('[data-search-button]'),
  filterPreview: app.querySelector('[data-filter-preview]'),
  status: app.querySelector('[data-status]'),
  totalCount: app.querySelector('[data-total-count]'),
  duplicateCount: app.querySelector('[data-duplicate-count]'),
  visibleCount: app.querySelector('[data-visible-count]'),
  localFilters: [...app.querySelectorAll('[data-local-filter]')],
  emptyState: app.querySelector('[data-empty-state]'),
  tableCard: app.querySelector('.table-card'),
};

const state = {
  rows: [],
  indexedRows: [],
  filteredRows: [],
  abortController: null,
  filterTimer: null,
};

app.querySelector('[data-editor]').hidden = isAndroid;
let searchGeneration = 0;
async function syncContacts() {
 const token = elements.tokenInput.value.trim();
 if (!token) return;
 const label = app.querySelector('[data-sync-status]');
 label.textContent = 'Actualizando…';
 try { const result = await loadContacts({ url: config.contactsUrl, token }); if (token !== elements.tokenInput.value.trim()) return; await saveToken(token); label.textContent = result.warning || `${result.contacts.length} contactos actualizados`; }
 catch (e) { label.textContent = e.message; }
}
app.querySelector('[data-sync]').onclick = syncContacts;
app.querySelector('[data-forget]').onclick = async () => { searchGeneration++; state.abortController?.abort(); await forgetToken(); elements.tokenInput.value = ''; setLoading(elements.searchButton, false); resetRows(); app.querySelector('[data-sync-status]').textContent = 'Token eliminado'; };
elements.tokenInput.addEventListener('change', () => { searchGeneration++; state.abortController?.abort(); setLoading(elements.searchButton, false); resetRows(); syncContacts(); });
readToken().then(token => { if (!elements.tokenInput.value && token) { elements.tokenInput.value = token; syncContacts(); } }).catch(() => app.querySelector('[data-sync-status]').textContent = 'Ingresá el token para configurar este móvil.');
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncContacts(); });
renderTableHead(app);
const virtualTable = createVirtualTable({
  root: app,
  rowHeight: config.virtualRowHeight,
});

elements.namesInput.addEventListener('input', updateFilterPreview);
elements.localFilters.forEach((input) => {
  input.addEventListener('input', () => {
    clearTimeout(state.filterTimer);
    state.filterTimer = setTimeout(applyLocalFilter, config.localFilterDebounceMs);
  });
});
elements.form.addEventListener('submit', handleSearch);
updateFilterPreview();

async function handleSearch(event) {
  event.preventDefault();

  const filtroBusqueda = namesToApiFilter(elements.namesInput.value);
  const token = elements.tokenInput.value.trim();

  if (!filtroBusqueda) {
    setStatus(elements.status, 'warning', 'Introduce al menos un nombre para buscar.');
    return;
  }

  if (!token) {
    setStatus(elements.status, 'warning', 'Introduce el token de la API.');
    return;
  }

  const generation = ++searchGeneration;
  const query = elements.namesInput.value;
  try { await saveToken(token); } catch { setStatus(elements.status, 'warning', 'No se pudo guardar el token en este dispositivo.'); }
  state.abortController?.abort();
  state.abortController = new AbortController();
  setLoading(elements.searchButton, true);
  setStatus(elements.status, 'info', 'Consultando API...');
  setEmptyState(false);

  try {
    const response = await combinedSearch({
      api: () => searchClients({ filtroBusqueda, token, signal: state.abortController.signal }),
      local: () => loadContacts({ url: config.contactsUrl, token }),
      query,
    });
    if (generation !== searchGeneration) return;

    setStatus(elements.status, 'info', `Procesando ${response.results.length.toLocaleString('es-ES')} registros...`);

    const { unique, indexedRows, duplicateCount } = await dedupeAndIndexRecords(response.results, {
      onProgress({ processed, total, unique: uniqueCount }) {
        setStatus(
          elements.status,
          'info',
          `Procesando ${processed.toLocaleString('es-ES')} de ${total.toLocaleString('es-ES')} registros. ${uniqueCount.toLocaleString('es-ES')} unicos.`,
        );
      },
    });

    if (generation !== searchGeneration) return;
    state.rows = unique;
    state.indexedRows = indexedRows;
    elements.duplicateCount.textContent = (duplicateCount + response.duplicateCount).toLocaleString('es-ES');
    elements.totalCount.textContent = unique.length.toLocaleString('es-ES');
    setLocalFiltersEnabled(unique.length > 0);
    clearLocalFilters();

    applyRows(unique);
    setStatus(
      elements.status,
      response.warnings.length ? 'warning' : 'success',
      `${unique.length.toLocaleString('es-ES')} resultados: ${unique.filter(row => row.Source === 'API').length} de API y ${unique.filter(row => row.Source === 'Local').length} locales. ${response.warnings.join(' ')}`,
    );
    setEmptyState(unique.length === 0, response.warnings.length ? 'Búsqueda incompleta' : 'Sin resultados', response.warnings.join(' ') || 'Probá con otro nombre.');
  } catch (error) {
    if (generation !== searchGeneration || error.name === 'AbortError') return;
    resetRows();
    setStatus(elements.status, 'error', error.message || 'Ocurrio un error consultando la API.');
    setEmptyState(true, 'No se pudo completar la busqueda', 'Revisá el aviso y volvé a intentar la búsqueda.');
  } finally {
    if (generation === searchGeneration) setLoading(elements.searchButton, false);
  }
}

function applyLocalFilter() {
  const filters = getLocalFilters();
  if (filters.length === 0) {
    applyRows(state.rows);
    return;
  }

  const filtered = [];
  for (const item of state.indexedRows) {
    if (matchesLocalFilters(item, filters)) filtered.push(item.row);
  }
  applyRows(filtered);
}

function getLocalFilters() {
  return elements.localFilters
    .map((input) => ({
      field: input.dataset.localFilter,
      terms: splitLocalFilterTerms(input.value),
    }))
    .filter((filter) => filter.terms.length > 0);
}

function matchesLocalFilters(item, filters) {
  return filters.every(({ field, terms }) => {
    const value = item.fields?.[field] || item.searchBlob;
    return terms.every((term) => value.includes(term));
  });
}

function applyRows(rows) {
  state.filteredRows = rows;
  virtualTable.setRows(rows);
  elements.visibleCount.textContent = rows.length.toLocaleString('es-ES');
  setEmptyState(rows.length === 0 && state.rows.length > 0, 'Sin coincidencias locales', 'Cambia el filtro local para ver los resultados cargados.');
}

function resetRows() {
  state.rows = [];
  state.indexedRows = [];
  state.filteredRows = [];
  virtualTable.setRows([]);
  elements.totalCount.textContent = '0';
  elements.duplicateCount.textContent = '0';
  elements.visibleCount.textContent = '0';
  clearLocalFilters();
  setLocalFiltersEnabled(false);
}

function clearLocalFilters() {
  elements.localFilters.forEach((input) => {
    input.value = '';
  });
}

function setLocalFiltersEnabled(isEnabled) {
  elements.localFilters.forEach((input) => {
    input.disabled = !isEnabled;
  });
}

function updateFilterPreview() {
  const filter = namesToApiFilter(elements.namesInput.value);
  elements.filterPreview.textContent = filter || '-';
}

function setEmptyState(isVisible, title = 'Listo para buscar', message = 'Introduce un nombre') {
  elements.emptyState.hidden = !isVisible;
  elements.emptyState.querySelector('h2').textContent = title;
  elements.emptyState.querySelector('p').textContent = message;
}
