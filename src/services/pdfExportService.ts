import { Worker, AttendanceData } from '../types/domain';
import { APP_CONFIG } from '../config/appConfig';
import { classifyAttendanceRecord } from '../domain/attendanceCatalog';
import { formatDateKey, isHoliday } from '../utils/dateUtils';

/** Normaliza texto hacia WinAnsi/Windows-1252 para evitar glifos corruptos en fuente estándar Helvetica de jsPDF. */
export const sanitizePdfText = (raw: unknown): string =>
    String(raw ?? '')
        .replace(/✓|✔/g, 'P')
        .replace(/[–—]/g, '-')
        .replace(/[•·]/g, ' - ')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[\u0000-\u001F]/g, ' ')
        // Conservar ASCII + Latin-1 extendido WinAnsi soportado por Helvetica estándar
        .replace(/[^\u0020-\u00FF€ŠŽšžŸŒœ]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

export const generatePDFReport = async (
    workers: Worker[], 
    attendance: AttendanceData, 
    title: string, 
    dateRange: { start: Date; end: Date },
    user: string,
    sectionFilter: string | null = null
) => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    const doc = new jsPDF();

    const companyName = APP_CONFIG.brandName;
    const generatedDate = new Date().toLocaleString('es-CL');
    const dateKey = formatDateKey(dateRange.start);
    const isDayHoliday = isHoliday(dateKey);

    // --- Header ---
    doc.setFillColor(8, 40, 64); // Azul Navy Corporativo Cambiaso (#082840)
    doc.rect(0, 0, 210, 30, 'F');
    doc.setFillColor(200, 168, 120); // Dorado Corporativo Cambiaso (#C8A878)
    doc.rect(0, 29, 210, 1.5, 'F');
    
    doc.setFontSize(22);
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.text(companyName, 14, 20);

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.text(`Generado el: ${generatedDate}`, 196, 20, { align: 'right' });

    // --- Info del Reporte ---
    doc.setFontSize(16);
    doc.setTextColor(31, 41, 55);
    doc.text(title, 14, 45);
    
    doc.setFontSize(10);
    doc.setTextColor(107, 114, 128);
    doc.text(`Solicitado por: ${user}${sectionFilter ? ` | Sección: ${sectionFilter}` : ''}`, 14, 52);
    doc.text(`Fecha reporte: ${dateKey}`, 14, 57);
    
    if (isDayHoliday) {
        doc.setTextColor(185, 28, 28); // Red 700
        doc.setFont("helvetica", "bold");
        doc.text("AVISO: Esta fecha corresponde a un Feriado Oficial en Chile.", 14, 64);
    }

    // --- Tabla ---
    const activeWorkers = workers
      .filter(w => w.active && (!sectionFilter || w.section === sectionFilter))
      .sort((a, b) => a.section.localeCompare(b.section, 'es') || a.name.localeCompare(b.name, 'es'));
    const tableBody = activeWorkers.map(w => {
        const record = attendance[w.id]?.[dateKey];
        let statusLabel = 'Sin Registro';
        
        if (record) {
            const cls = classifyAttendanceRecord(record);
            statusLabel = `${cls.shortCode} · ${cls.name}`;
        } else if (isDayHoliday) {
            statusLabel = 'Feriado';
        }

        return [
            w.rut,
            w.name,
            w.section,
            statusLabel,
            record?.comment || (isDayHoliday && !record ? 'Día Festivo' : '-')
        ];
    });

    autoTable(doc, {
        startY: isDayHoliday ? 70 : 65,
        head: [['RUT', 'Trabajador', 'Sección', 'Estado', 'Observaciones']],
        body: tableBody,
        theme: 'grid',
        headStyles: { 
            fillColor: [2, 94, 135], 
            textColor: 255,  
            fontStyle: 'bold',
            halign: 'left'
        },
        styles: { 
            fontSize: 9, 
            cellPadding: 3 
        },
        columnStyles: {
            0: { cellWidth: 28, fontStyle: 'bold' },
            3: { fontStyle: 'bold' }
        },
        didParseCell: function(data: any) {
            // Colorear estados
            if (data.section === 'body' && data.column.index === 3) {
                const text = String(data.cell.raw ?? '');
                if (text.startsWith('AS') || text.startsWith('AC') || text === 'Ausente') data.cell.styles.textColor = [220, 38, 38];
                else if (text.startsWith('P ')) data.cell.styles.textColor = [5, 150, 105];
                else if (text.startsWith('AT') || text === 'Atraso') data.cell.styles.textColor = [217, 119, 6];
                else if (text.startsWith('LIB')) data.cell.styles.textColor = [13, 148, 136];
                else if (text === 'Feriado') data.cell.styles.textColor = [147, 51, 234];
            }
        }
    });

    // --- Footer ---
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(156, 163, 175);
        doc.text(`Página ${i} de ${pageCount} - Documento Confidencial - ${companyName}`, 105, 290, { align: 'center' });
    }

    const safeCompany = companyName.replace(/[^\w-]+/g, '');
    doc.save(`Reporte_${dateKey}_${safeCompany}.pdf`);
};

export interface GerencialPdfInput {
    title: string;
    subtitle: string;
    user: string;
    kpis: { label: string; value: string }[];
    rows: {
        dateKey: string;
        workerRut: string;
        workerName: string;
        section: string;
        code?: string;
        category?: string;
        scheduleLabel?: string;
        typeName: string;
        reason: string;
        comment: string;
        updatedBy: string;
    }[];
    fileName?: string;
}

export const generateGerencialPdfBytes = async (input: GerencialPdfInput): Promise<Uint8Array> => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const companyName = sanitizePdfText(APP_CONFIG.brandName);
    const generatedDate = sanitizePdfText(new Date().toLocaleString('es-CL'));

    doc.setFillColor(8, 40, 64);
    doc.rect(0, 0, 297, 26, 'F');
    doc.setFillColor(200, 168, 120);
    doc.rect(0, 25, 297, 1.5, 'F');
    doc.setFontSize(16);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text(sanitizePdfText(`${companyName} - ${input.title}`), 12, 16.5, { maxWidth: 195 });
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(sanitizePdfText(`Generado: ${generatedDate} | Usuario: ${input.user}`), 285, 16.5, { align: 'right' });

    doc.setTextColor(31, 41, 55);
    doc.setFontSize(9.5);
    const truncated = input.rows.length > 1500;
    const subtitleText = sanitizePdfText(
        `${input.subtitle}${truncated ? ` (Mostrando primeros 1.500 de ${input.rows.length} registros)` : ''}`
    );
    const subLines = doc.splitTextToSize(subtitleText || '-', 273) as string[];
    doc.text(subLines, 12, 33);

    // Franja KPI con ajuste automático de línea
    const kpiLine = sanitizePdfText(input.kpis.map(k => `${k.label}: ${k.value}`).join('  |  '));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const kpiY = 33 + subLines.length * 4.5 + 1.5;
    const kpiLines = doc.splitTextToSize(kpiLine || '-', 273) as string[];
    doc.text(kpiLines, 12, kpiY);

    const bodyRows = input.rows.length === 0
        ? [['Sin registros para los filtros seleccionados', '', '', '', '', '', '', '', '', '', '']]
        : input.rows.slice(0, 1500).map(r => [
            sanitizePdfText(r.dateKey) || '-',
            sanitizePdfText(r.workerRut) || '-',
            sanitizePdfText(r.workerName) || '-',
            sanitizePdfText(r.section) || '-',
            sanitizePdfText(r.scheduleLabel) || '-',
            sanitizePdfText(r.code) || '-',
            sanitizePdfText(r.typeName) || '-',
            sanitizePdfText(r.category) || '-',
            sanitizePdfText(r.reason) || '-',
            sanitizePdfText(r.comment) || '-',
            sanitizePdfText(r.updatedBy) || '-',
        ]);

    autoTable(doc, {
        startY: kpiY + kpiLines.length * 4 + 3,
        margin: { left: 10, right: 10, bottom: 12 },
        head: [['Fecha', 'RUT', 'Trabajador', 'Sección', 'Jornada', 'Cód.', 'Novedad', 'Categoría', 'Motivo', 'Observaciones', 'Resp.']],
        body: bodyRows,
        theme: 'grid',
        headStyles: { fillColor: [2, 94, 135], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
        styles: { fontSize: 7.2, cellPadding: 1.8, overflow: 'linebreak' },
    });

    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizePdfText(`Página ${i} de ${pageCount} - ${companyName}`), 148.5, 204, { align: 'center' });
    }

    return new Uint8Array(doc.output('arraybuffer'));
};

export const generateGerencialPdfReport = async (input: GerencialPdfInput): Promise<void> => {
    const bytes = await generateGerencialPdfBytes(input);
    const { triggerBlobDownload } = await import('./excelExportService');
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerBlobDownload(new Blob([copy], { type: 'application/pdf' }), input.fileName ?? `Informe_Gerencial_${formatDateKey(new Date())}.pdf`);
};

export interface GanttPdfInput {
    monthLabel: string;
    monthPrefix: string;
    user: string;
    filterSummary: string;
    dayHeaders: string[];
    rows: {
        workerName: string;
        rut: string;
        section: string;
        dayCodes: string[];
        presentCount: number;
        lateCount: number;
        absentCount: number;
        libCount: number;
        justifiedCount: number;
    }[];
    dailyTotals: {
        present: number;
        incidents: number;
    }[];
}

const GANTT_PDF_COLORS: Record<string, { bg: [number, number, number]; fg: [number, number, number] }> = {
    P: { bg: [209, 250, 229], fg: [6, 95, 70] },
    '✓': { bg: [209, 250, 229], fg: [6, 95, 70] },
    PP: { bg: [207, 250, 254], fg: [14, 116, 144] },
    AT: { bg: [255, 237, 213], fg: [154, 52, 18] },
    AS: { bg: [254, 226, 226], fg: [185, 28, 28] },
    AC: { bg: [254, 243, 199], fg: [180, 83, 9] },
    LIB: { bg: [204, 251, 241], fg: [15, 118, 110] },
    LIC: { bg: [252, 231, 243], fg: [157, 23, 77] },
    VAC: { bg: [219, 234, 254], fg: [29, 78, 216] },
    PE: { bg: [243, 232, 255], fg: [109, 40, 217] },
    PC: { bg: [224, 231, 255], fg: [67, 56, 202] },
};

/** Genera bytes binarios PDF A4 horizontal de Carta Gantt (31 días caben dentro de 281mm útiles). */
export const generateGanttPdfBytes = async (input: GanttPdfInput): Promise<Uint8Array> => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const companyName = sanitizePdfText(APP_CONFIG.brandName);
    const generatedDate = sanitizePdfText(new Date().toLocaleString('es-CL'));

    // Cabecera corporativa Cambiaso
    doc.setFillColor(8, 40, 64);
    doc.rect(0, 0, 297, 22, 'F');
    doc.setFillColor(200, 168, 120);
    doc.rect(0, 21, 297, 1.3, 'F');
    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text(sanitizePdfText(`${companyName} - Carta Gantt Mensual (${input.monthLabel})`), 10, 14, { maxWidth: 190 });
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(sanitizePdfText(`Generado: ${generatedDate} | Usuario: ${input.user}`), 287, 14, { align: 'right' });

    doc.setTextColor(51, 65, 85);
    doc.setFontSize(8);
    doc.text(sanitizePdfText(`Filtros: ${input.filterSummary || 'Todos los trabajadores'} | Total listado: ${input.rows.length}`), 10, 28, { maxWidth: 277 });
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7.2);
    doc.text('Códigos: P=Presente | PP=Retiro/Permiso | AS=Aus. s/aviso | AC=Aus. c/aviso | LIB=Libre | LIC=Licencia | VAC=Vacaciones | PE=Perm. Esp. | AT=Atraso | PC=Pacto', 10, 32.5);

    const dayCount = Math.max(1, input.dayHeaders.length);
    const safeDayHeaders = input.dayHeaders.map(h => sanitizePdfText(h));
    const head = [[
        'Trabajador',
        'RUT',
        'Sección',
        ...safeDayHeaders,
        'P',
        'AT',
        'AUS',
        'LIB',
        'JUS',
    ]];

    const paddedDailyTotals = Array.from({ length: dayCount }, (_, i) => input.dailyTotals[i] ?? { present: 0, incidents: 0 });
    const totalRow = [
        'Totales diarios (Pres. / Aus.)',
        '',
        '',
        ...paddedDailyTotals.map(d => `${d.present}/${d.incidents}`),
        input.rows.reduce((s, r) => s + r.presentCount, 0),
        input.rows.reduce((s, r) => s + r.lateCount, 0),
        input.rows.reduce((s, r) => s + r.absentCount, 0),
        input.rows.reduce((s, r) => s + r.libCount, 0),
        input.rows.reduce((s, r) => s + r.justifiedCount, 0),
    ];

    const emptyRow = [[{
        content: 'Sin trabajadores ni registros para mostrar en este período.',
        colSpan: 3 + dayCount + 5,
        styles: { halign: 'center' as const, fontStyle: 'italic' as const },
    }]];
    const body = input.rows.length === 0
        ? emptyRow
        : [
            ...input.rows.map(r => [
                sanitizePdfText(r.workerName) || '-',
                sanitizePdfText(r.rut) || '-',
                sanitizePdfText(r.section) || '-',
                ...Array.from({ length: dayCount }, (_, i) => {
                    const token = sanitizePdfText(r.dayCodes[i] ?? '');
                    return token;
                }),
                r.presentCount,
                r.lateCount,
                r.absentCount,
                r.libCount,
                r.justifiedCount,
            ]),
            totalRow,
        ];

    // Ajuste matemático para encajar exactamente en 281mm útiles (A4 landscape 297mm - 16mm márgenes) hasta 31 días
    const printableWidth = 281;
    const workerColW = 28;
    const rutColW = 17;
    const sectionColW = 15;
    const sumColW = 7.6;
    const remainingForDays = printableWidth - (workerColW + rutColW + sectionColW + 5 * sumColW);
    const dayColW = Math.min(5.7, Math.max(4.3, Math.floor((remainingForDays / dayCount) * 100) / 100));

    const firstDayColIdx = 3;
    const lastDayColIdx = 3 + dayCount - 1;
    const columnStyles: Record<number, { cellWidth?: number; halign?: 'left' | 'center' | 'right'; fontStyle?: 'bold' | 'normal' }> = {
        0: { cellWidth: workerColW, fontStyle: 'bold', halign: 'left' },
        1: { cellWidth: rutColW, halign: 'left' },
        2: { cellWidth: sectionColW, halign: 'left' },
    };
    for (let c = firstDayColIdx; c <= lastDayColIdx; c++) {
        columnStyles[c] = { cellWidth: dayColW, halign: 'center' };
    }
    for (let c = lastDayColIdx + 1; c <= lastDayColIdx + 5; c++) {
        columnStyles[c] = { cellWidth: sumColW, halign: 'center', fontStyle: 'bold' };
    }

    autoTable(doc, {
        startY: 36,
        margin: { left: 8, right: 8, bottom: 12 },
        head,
        body,
        theme: 'grid',
        headStyles: {
            fillColor: [2, 94, 135],
            textColor: 255,
            fontStyle: 'bold',
            halign: 'center',
            fontSize: dayCount >= 28 ? 5.1 : 5.8,
            cellPadding: { top: 0.65, right: 0.2, bottom: 0.65, left: 0.2 },
        },
        styles: {
            fontSize: dayCount >= 28 ? 5.1 : 5.8,
            cellPadding: { top: 0.6, right: 0.2, bottom: 0.6, left: 0.2 },
            lineColor: [203, 213, 225],
            lineWidth: 0.15,
            overflow: 'ellipsize',
        },
        columnStyles,
        didParseCell: (data) => {
            if (data.section !== 'body') return;
            const isTotalRow = input.rows.length > 0 && data.row.index === body.length - 1;
            if (isTotalRow) {
                data.cell.styles.fillColor = [226, 232, 240];
                data.cell.styles.textColor = [15, 23, 42];
                data.cell.styles.fontStyle = 'bold';
                return;
            }
            if (data.column.index >= firstDayColIdx && data.column.index <= lastDayColIdx) {
                const raw = String(data.cell.raw ?? '').trim().toUpperCase();
                const palette = GANTT_PDF_COLORS[raw];
                if (palette) {
                    data.cell.styles.fillColor = palette.bg;
                    data.cell.styles.textColor = palette.fg;
                    data.cell.styles.fontStyle = 'bold';
                }
            }
        },
    });

    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizePdfText(`Página ${i} de ${pageCount} | ${companyName} | Carta Gantt ${input.monthPrefix}`), 148.5, 204, { align: 'center' });
    }

    return new Uint8Array(doc.output('arraybuffer'));
};

export const generateGanttPdfReport = async (input: GanttPdfInput): Promise<void> => {
    const bytes = await generateGanttPdfBytes(input);
    const { triggerBlobDownload } = await import('./excelExportService');
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerBlobDownload(new Blob([copy], { type: 'application/pdf' }), `Carta_Gantt_${input.monthPrefix}.pdf`);
};