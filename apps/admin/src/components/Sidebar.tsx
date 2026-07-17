import { useState } from 'preact/hooks';
import logoUrl from '../../assets/logo.png';
import './Sidebar.css';

export type NavKey = 'upload' | 'documents';

export interface SidebarProps {
  active: NavKey;
}

const NAV_ITEMS: Array<{ key: NavKey; href: string; label: string; hint: string }> = [
  { key: 'upload', href: '/', label: 'Subir archivos', hint: 'PDF y URLs' },
  { key: 'documents', href: '/documentos', label: 'Documentos', hint: 'Ver y administrar' },
];

function UploadIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M12 15V4m0 0 4 4m-4-4-4 4M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"
      />
    </svg>
  );
}

function DocumentsIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
        d="M7 3.75h7.25L19 8.5V19a1.25 1.25 0 0 1-1.25 1.25H7A1.25 1.25 0 0 1 5.75 19V5A1.25 1.25 0 0 1 7 3.75Z"
      />
      <path stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M14 3.75V8.5h4.75" />
      <path stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M9 12.5h6M9 15.75h6" />
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M4 6.5h16M4 12h16M4 17.5h16" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export default function Sidebar({ active }: SidebarProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        class="sidebar-mobile-toggle"
        onClick={() => setIsOpen(true)}
        aria-label="Abrir menú"
      >
        <MenuIcon />
      </button>

      {isOpen && <div class="sidebar-backdrop" onClick={() => setIsOpen(false)} />}

      <aside class={`sidebar-floating ${isOpen ? 'is-open' : ''}`}>
        <div class="sidebar-brand">
          <img class="sidebar-logo" src={logoUrl.src} alt="" aria-hidden="true" />
          <div class="sidebar-brand-text">
            <strong>Talento Humano</strong>
            <span>Consola ARKHO</span>
          </div>
          <button
            type="button"
            class="sidebar-close"
            onClick={() => setIsOpen(false)}
            aria-label="Cerrar menú"
          >
            <CloseIcon />
          </button>
        </div>

        <nav class="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.key}
              href={item.href}
              class={`sidebar-nav-item ${active === item.key ? 'is-active' : ''}`}
              aria-current={active === item.key ? 'page' : undefined}
            >
              <span class="sidebar-nav-icon">
                {item.key === 'upload' ? <UploadIcon /> : <DocumentsIcon />}
              </span>
              <span class="sidebar-nav-label">
                <span class="sidebar-nav-title">{item.label}</span>
                <span class="sidebar-nav-hint">{item.hint}</span>
              </span>
            </a>
          ))}
        </nav>

        <div class="sidebar-footer">
          <span>Talento Humano RAG</span>
        </div>
      </aside>
    </>
  );
}
