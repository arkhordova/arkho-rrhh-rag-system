import { extractHtmlText, extractHtmlTitle } from '../src/parsers/html';

describe('extractHtmlText', () => {
  it('extracts visible text and strips tags', () => {
    const html = '<html><body><h1>Beneficios</h1><p>Todos los empleados reciben seguro médico.</p></body></html>';
    const text = extractHtmlText(html);

    expect(text).toContain('Beneficios');
    expect(text).toContain('Todos los empleados reciben seguro médico.');
    expect(text).not.toContain('<h1>');
  });

  it('removes script, style, and chrome elements', () => {
    const html = `
      <html>
        <head><style>.x{color:red}</style></head>
        <body>
          <nav>Menú de navegación</nav>
          <script>alert('no');</script>
          <main>Contenido real del artículo.</main>
          <footer>Pie de página</footer>
        </body>
      </html>`;
    const text = extractHtmlText(html);

    expect(text).toContain('Contenido real del artículo.');
    expect(text).not.toContain('Menú de navegación');
    expect(text).not.toContain('Pie de página');
    expect(text).not.toContain('color:red');
    expect(text).not.toContain("alert(");
  });

  it('collapses excessive whitespace', () => {
    const html = '<p>Línea uno.</p>\n\n\n\n<p>Línea dos.</p>';
    const text = extractHtmlText(html);

    expect(text).not.toMatch(/\n{3,}/);
  });
});

describe('extractHtmlTitle', () => {
  it('returns the trimmed <title> text', () => {
    const html = '<html><head><title>  Guía de Onboarding  </title></head><body></body></html>';
    expect(extractHtmlTitle(html)).toBe('Guía de Onboarding');
  });

  it('returns undefined when there is no title', () => {
    const html = '<html><body><p>Sin título</p></body></html>';
    expect(extractHtmlTitle(html)).toBeUndefined();
  });
});
