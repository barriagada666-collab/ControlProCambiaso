import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { buildXlsxBytes } from '../../services/excelExportService';
import { extractFileContent } from './fileExtractors';

describe('fileExtractors & excelExportService', () => {
  it('genera .xlsx válido con buildXlsxBytes y lo vuelve a leer con extractFileContent', async () => {
    const xlsxBytes = buildXlsxBytes([
      {
        name: 'Resumen',
        headers: ['Trabajador', 'RUT', 'Días'],
        rows: [['Juan Pérez', '12.345.678-5', 22]],
      },
    ]);
    const copy = new Uint8Array(xlsxBytes.byteLength);
    copy.set(xlsxBytes);
    const extracted = await extractFileContent('informe.xlsx', copy.buffer);
    expect(extracted.sourceType).toBe('FILE_XLSX');
    expect(extracted.sheets).toHaveLength(1);
    expect(extracted.sheets[0].name).toBe('Resumen');
    expect(extracted.sheets[0].matrix).toEqual([
      ['Trabajador', 'RUT', 'Días'],
      ['Juan Pérez', '12.345.678-5', 22],
    ]);
  });

  it('extrae tablas HTML guardadas con extensión .xls y texto/tablas desde .docx', async () => {
    const htmlXls = new TextEncoder().encode(
      '<html><body><table><tr><th>Nombre</th><th>RUT</th></tr><tr><td>Ana Díaz</td><td>11.111.111-1</td></tr></table></body></html>'
    ).buffer;
    const xlsRes = await extractFileContent('reporte.xls', htmlXls);
    expect(xlsRes.sourceType).toBe('FILE_XLS');
    expect(xlsRes.sheets[0].matrix).toEqual([
      ['Nombre', 'RUT'],
      ['Ana Díaz', '11.111.111-1'],
    ]);

    const docxZip = zipSync({
      'word/document.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>02-11-2026</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Jonathan Fernández RUT: 18.031.944-1 L / M</w:t></w:r></w:p>' +
        '</w:body></w:document>'
      ),
    });
    const dCopy = new Uint8Array(docxZip.byteLength);
    dCopy.set(docxZip);
    const docxRes = await extractFileContent('novedades.docx', dCopy.buffer);
    expect(docxRes.sourceType).toBe('FILE_DOCX');
    expect(docxRes.text).toContain('02-11-2026');
    expect(docxRes.text).toContain('Jonathan Fernández');
  });

  it('extrae cuerpo y archivos adjuntos desde correo .eml MIME', async () => {
    const csvPayload = btoa('Nombre;RUT;Estado\nPedro Silva;11.222.333-9;P');
    const eml = [
      'From: supervisor@cambiaso.cl',
      'Subject: Asistencia Sellado Noviembre 2026',
      'Content-Type: multipart/mixed; boundary="BOUNDARY123"',
      '',
      '--BOUNDARY123',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '02-11-2026',
      'Luis Apablaza RUT: 10.445.448-8 S / Aviso',
      '',
      '--BOUNDARY123',
      'Content-Type: text/csv; name="detalle.csv"',
      'Content-Disposition: attachment; filename="detalle.csv"',
      'Content-Transfer-Encoding: base64',
      '',
      csvPayload,
      '--BOUNDARY123--',
    ].join('\r\n');

    const res = await extractFileContent('correo.eml', new TextEncoder().encode(eml).buffer);
    expect(res.sourceType).toBe('FILE_EML');
    expect(res.subject).toBe('Asistencia Sellado Noviembre 2026');
    expect(res.text).toContain('Luis Apablaza');
    expect(res.attachments).toHaveLength(1);
    expect(res.attachments[0].filename).toBe('detalle.csv');

    const attCopy = new Uint8Array(res.attachments[0].content.byteLength);
    attCopy.set(res.attachments[0].content);
    const attExtracted = await extractFileContent(res.attachments[0].filename, attCopy.buffer);
    expect(attExtracted.sheets[0].matrix[1]).toEqual(['Pedro Silva', '11.222.333-9', 'P']);
  });

  it('extrae asunto, cuerpo y adjunto desde un contenedor Outlook .msg (CFBF)', async () => {
    const { default: CFB } = await import('cfb');
    const cfb = CFB.utils.cfb_new();
    const utf16 = (s: string) => {
      const out = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) {
        const code = s.charCodeAt(i);
        out[i * 2] = code & 0xff;
        out[i * 2 + 1] = code >> 8;
      }
      return out;
    };
    CFB.utils.cfb_add(cfb, '/__substg1.0_0037001F', utf16('Asistencia Outlook MSG'));
    CFB.utils.cfb_add(cfb, '/__substg1.0_1000001F', utf16('02-11-2026\nJonathan Fernández RUT: 18.031.944-1 L / M'));
    CFB.utils.cfb_add(cfb, '/__attach_version1.0_#00000000/__substg1.0_3707001F', utf16('novedad.txt'));
    CFB.utils.cfb_add(cfb, '/__attach_version1.0_#00000000/__substg1.0_37010102', new TextEncoder().encode('03-11-2026\nJosé Vega RUT: 8.859.468-1 L / M'));

    const written = CFB.write(cfb, { type: 'array' }) as Uint8Array;
    const msgBuf = new Uint8Array(written).buffer;
    const extracted = await extractFileContent('correo.msg', msgBuf);
    expect(extracted.sourceType).toBe('FILE_MSG');
    expect(extracted.subject).toBe('Asistencia Outlook MSG');
    expect(extracted.text).toContain('Jonathan Fernández');
    expect(extracted.attachments).toHaveLength(1);
    expect(extracted.attachments[0].filename).toBe('novedad.txt');
  });

  it('extrae texto y tablas desde archivos .doc heredados (RTF y HTML)', async () => {
    const rtfBytes = new TextEncoder().encode(
      '{\\rtf1\\ansi\\deff0 02-11-2026\\par Jonathan Fern\\\'e1ndez RUT: 18.031.944-1 L / M\\par}'
    ).buffer;
    const rtfRes = await extractFileContent('reporte_legacy.doc', rtfBytes);
    expect(rtfRes.sourceType).toBe('FILE_DOC');
    expect(rtfRes.text).toContain('Jonathan Fernández');
    expect(rtfRes.text).toContain('18.031.944-1');

    const htmlDoc = new TextEncoder().encode(
      '<html><body><table><tr><th>Nombre</th><th>RUT</th></tr><tr><td>Carlos Perez</td><td>8.985.782-1</td></tr></table></body></html>'
    ).buffer;
    const htmlRes = await extractFileContent('planilla_word.doc', htmlDoc);
    expect(htmlRes.sourceType).toBe('FILE_DOC');
    expect(htmlRes.sheets).toHaveLength(1);
    expect(htmlRes.text).toContain('Carlos Perez');
  });
});
