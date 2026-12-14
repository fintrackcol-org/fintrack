import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Footer from '@/components/layout/Footer';
import { CONTACT_EMAIL } from '@/pages/legal/legalContent';

describe('Footer: soporte', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Footer />
    </MemoryRouter>,
  );

  it('muestra el correo de soporte como enlace, el mismo de las páginas legales', () => {
    expect(html).toContain('>Soporte</h3>');
    expect(html).toMatch(new RegExp(`<a href="mailto:${CONTACT_EMAIL}"[^>]*>${CONTACT_EMAIL}</a>`));
  });
});
