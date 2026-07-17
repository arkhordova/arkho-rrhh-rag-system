import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { listDocuments, deleteDocument, type DocumentRecord, type DocumentStatus } from '../lib/api';
import './DocumentsPage.css';

export interface DocumentsPageProps {
  apiUrl: string;
}

const POLL_INTERVAL_MS = 5000;

const STATUS_LABEL: Record<DocumentStatus, string> = {
  PENDING: 'Pendiente',
  INDEXING: 'Indexando',
  INDEXED: 'Indexado',
  FAILED: 'Falló',
};

const STATUS_CLASS: Record<DocumentStatus, string> = {
  PENDING: 'status-pending',
  INDEXING: 'status-indexing',
  INDEXED: 'status-indexed',
  FAILED: 'status-failed',
};

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date(iso)
    );
  } catch {
    return iso;
  }
}

function EmptyIcon() {
  return (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linejoin="round"
        d="M7 3.75h7.25L19 8.5V19a1.25 1.25 0 0 1-1.25 1.25H7A1.25 1.25 0 0 1 5.75 19V5A1.25 1.25 0 0 1 7 3.75Z"
      />
      <path stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" d="M14 3.75V8.5h4.75" />
    </svg>
  );
}

const SKELETON_ROWS = 5;

function DocumentsSkeleton() {
  return (
    <div class="documents-skeleton">
      <p class="sr-only" role="status">
        Cargando documentos…
      </p>
      <div aria-hidden="true">
        {Array.from({ length: SKELETON_ROWS }).map((_, index) => (
          <div class="skeleton-row" key={index}>
            <span class="skeleton-bar skeleton-checkbox" />
            <span class="skeleton-col-doc">
              <span class="skeleton-bar" style={{ width: `${62 - index * 4}%` }} />
              <span class="skeleton-bar skeleton-bar-sm" style={{ width: `${40 - index * 3}%` }} />
            </span>
            <span class="skeleton-bar skeleton-col-type" />
            <span class="skeleton-bar skeleton-pill skeleton-col-status" />
            <span class="skeleton-bar skeleton-col-chunks" />
            <span class="skeleton-bar skeleton-col-date" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DocumentsPage({ apiUrl }: DocumentsPageProps) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [listError, setListError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const refreshDocuments = useCallback(async () => {
    try {
      const docs = await listDocuments(apiUrl);
      setDocuments(docs);
      setListError('');
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Error al listar documentos.');
    } finally {
      setIsLoading(false);
    }
  }, [apiUrl]);

  useEffect(() => {
    refreshDocuments();
    const interval = setInterval(refreshDocuments, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refreshDocuments]);

  // Keep the selection in sync as documents are deleted elsewhere or the poll refreshes the list.
  useEffect(() => {
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => documents.some((doc) => doc.docId === id)));
      return next.size === current.size ? current : next;
    });
  }, [documents]);

  const isRowBusy = (docId: string) => bulkDeleting || deletingId === docId;

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const plural = ids.length === 1 ? '' : 's';
    if (
      !confirm(
        `¿Borrar ${ids.length} documento${plural}? Esto elimina sus fragmentos del índice y no se puede deshacer.`
      )
    ) {
      return;
    }

    setBulkDeleting(true);
    setBulkProgress({ done: 0, total: ids.length });
    const failedLabels: string[] = [];

    for (const docId of ids) {
      setDeletingId(docId);
      try {
        await deleteDocument(apiUrl, docId);
      } catch {
        const doc = documents.find((d) => d.docId === docId);
        failedLabels.push(doc?.title ?? doc?.source ?? docId);
      }
      setBulkProgress((current) => (current ? { ...current, done: current.done + 1 } : current));
    }

    setDeletingId(null);
    setBulkProgress(null);
    setBulkDeleting(false);
    setSelectedIds(new Set());
    await refreshDocuments();

    if (failedLabels.length > 0) {
      alert(`No se pudieron borrar ${failedLabels.length} documento(s): ${failedLabels.join(', ')}`);
    }
  }

  function toggleSelect(docId: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((current) => {
      const allSelected = filtered.length > 0 && filtered.every((doc) => current.has(doc.docId));
      const next = new Set(current);
      filtered.forEach((doc) => (allSelected ? next.delete(doc.docId) : next.add(doc.docId)));
      return next;
    });
  }

  const filtered = query.trim()
    ? documents.filter((doc) =>
        `${doc.title ?? ''} ${doc.source}`.toLowerCase().includes(query.trim().toLowerCase())
      )
    : documents;

  const allFilteredSelected = filtered.length > 0 && filtered.every((doc) => selectedIds.has(doc.docId));
  const someFilteredSelected = filtered.some((doc) => selectedIds.has(doc.docId));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected && !allFilteredSelected;
    }
  }, [someFilteredSelected, allFilteredSelected]);

  return (
    <div class="documents-page">
      <section class="admin-card">
        <div class="admin-card-header">
          <h2>Documentos cargados</h2>
          {documents.length > 0 && (
            <input
              type="search"
              class="documents-search"
              placeholder="Buscar por nombre…"
              value={query}
              onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
            />
          )}
        </div>

        {listError && <p class="admin-error">{listError}</p>}

        {selectedIds.size > 0 && (
          <div class="documents-bulk-bar">
            <span class="documents-bulk-count">
              {selectedIds.size} seleccionado{selectedIds.size === 1 ? '' : 's'}
            </span>
            <div class="documents-bulk-actions">
              {bulkProgress && (
                <span class="documents-bulk-progress">
                  Borrando {bulkProgress.done}/{bulkProgress.total}…
                </span>
              )}
              <button
                type="button"
                class="admin-button ghost"
                onClick={() => setSelectedIds(new Set())}
                disabled={bulkDeleting}
              >
                Cancelar
              </button>
              <button
                type="button"
                class="admin-button danger-solid"
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
              >
                {bulkDeleting ? 'Borrando…' : `Eliminar seleccionados (${selectedIds.size})`}
              </button>
            </div>
          </div>
        )}

        {isLoading ? (
          <DocumentsSkeleton />
        ) : documents.length === 0 && !listError ? (
          <div class="admin-empty">
            <EmptyIcon />
            <p>Todavía no se ha cargado ningún documento.</p>
          </div>
        ) : (
          <div class="admin-table-wrapper">
            <table class="admin-table">
              <thead>
                <tr>
                  <th class="col-checkbox">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAll}
                      disabled={bulkDeleting || filtered.length === 0}
                      aria-label="Seleccionar todos"
                    />
                  </th>
                  <th>Documento</th>
                  <th>Tipo</th>
                  <th>Estado</th>
                  <th>Fragmentos</th>
                  <th>Actualizado</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((doc) => (
                  <tr key={doc.docId} class={selectedIds.has(doc.docId) ? 'is-selected' : ''}>
                    <td class="col-checkbox">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(doc.docId)}
                        onChange={() => toggleSelect(doc.docId)}
                        disabled={isRowBusy(doc.docId)}
                        aria-label={`Seleccionar ${doc.title ?? doc.source}`}
                      />
                    </td>
                    <td>
                      <span class="doc-title">{doc.title ?? doc.source}</span>
                      <span class="doc-source">{doc.source}</span>
                    </td>
                    <td>{doc.type === 'pdf' ? 'PDF' : 'URL'}</td>
                    <td>
                      <span class={`badge ${STATUS_CLASS[doc.status]}`}>
                        {STATUS_LABEL[doc.status]}
                      </span>
                    </td>
                    <td>{doc.chunkCount ?? '—'}</td>
                    <td>{formatDate(doc.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <p class="admin-empty-inline">Ningún documento coincide con “{query}”.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
