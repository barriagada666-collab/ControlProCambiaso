import { Worker, AttendanceData } from '../types/domain';
import { APP_CONFIG } from '../config/appConfig';
import { classifyAttendanceRecord } from '../domain/attendanceCatalog';
import { formatDateKey, isHoliday } from '../utils/dateUtils';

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

export const generateGerencialPdfReport = async (input: GerencialPdfInput): Promise<void> => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape' });
    const companyName = APP_CONFIG.brandName;
    const generatedDate = new Date().toLocaleString('es-CL');

    doc.setFillColor(8, 40, 64);
    doc.rect(0, 0, 297, 26, 'F');
    doc.setFillColor(200, 168, 120);
    doc.rect(0, 25, 297, 1.5, 'F');
    doc.setFontSize(18);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text(`${companyName} — ${input.title}`, 14, 17);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Generado: ${generatedDate} | Usuario: ${input.user}`, 283, 17, { align: 'right' });

    doc.setTextColor(31, 41, 55);
    doc.setFontSize(10);
    doc.text(input.subtitle, 14, 34);

    // Franja KPI
    const kpiLine = input.kpis.map(k => `${k.label}: ${k.value}`).join('   |   ');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(kpiLine, 14, 41);

    autoTable(doc, {
        startY: 47,
        head: [['Fecha', 'RUT', 'Trabajador', 'Sección', 'Jornada', 'Cód.', 'Novedad', 'Categoría', 'Motivo', 'Observaciones', 'Resp.']],
        body: input.rows.slice(0, 1500).map(r => [
            r.dateKey,
            r.workerRut,
            r.workerName,
            r.section,
            r.scheduleLabel || '-',
            r.code || '-',
            r.typeName,
            r.category || '-',
            r.reason || '-',
            r.comment || '-',
            r.updatedBy || '-',
        ]),
        theme: 'grid',
        headStyles: { fillColor: [2, 94, 135], textColor: 255, fontStyle: 'bold' },
        styles: { fontSize: 7.5, cellPadding: 2 },
    });

    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(156, 163, 175);
        doc.text(`Página ${i} de ${pageCount} - ${companyName}`, 148, 204, { align: 'center' });
    }

    doc.save(input.fileName ?? `Informe_Gerencial_${formatDateKey(new Date())}.pdf`);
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

/** Genera el PDF horizontal completo de la Carta Gantt mensual (trabajadores, días, códigos y totales). */
export const generateGanttPdfReport = async (input: GanttPdfInput): Promise<void> => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const companyName = APP_CONFIG.brandName;
    const generatedDate = new Date().toLocaleString('es-CL');

    // Cabecera corporativa Cambiaso
    doc.setFillColor(8, 40, 64);
    doc.rect(0, 0, 297, 22, 'F');
    doc.setFillColor(200, 168, 120);
    doc.rect(0, 21, 297, 1.3, 'F');
    doc.setFontSize(15);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text(`${companyName} — Carta Gantt Mensual (${input.monthLabel})`, 10, 14);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`Generado: ${generatedDate} | Usuario: ${input.user}`, 287, 14, { align: 'right' });

    doc.setTextColor(51, 65, 85);
    doc.setFontSize(8);
    doc.text(`Filtros: ${input.filterSummary || 'Todos los trabajadores'} | Total listado: ${input.rows.length}`, 10, 28);
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7.2);
    doc.text('Códigos: P=Presente · PP=Retiro/Permiso · AS=Aus. s/aviso · AC=Aus. c/aviso · LIB=Libre · LIC=Licencia · VAC=Vacaciones · PE=Perm. Esp. · AT=Atraso · PC=Pacto', 10, 32.5);

    const head = [[
        'Trabajador',
        'RUT',
        'Sección',
        ...input.dayHeaders,
        'P',
        'AT',
        'AUS',
        'LIB',
        'JUS',
    ]];

    const totalRow = [
        'Totales diarios (Pres. / Aus.)',
        '',
        '',
        ...input.dailyTotals.map(d => `${d.present}/${d.incidents}`),
        input.rows.reduce((s, r) => s + r.presentCount, 0),
        input.rows.reduce((s, r) => s + r.lateCount, 0),
        input.rows.reduce((s, r) => s + r.absentCount, 0),
        input.rows.reduce((s, r) => s + r.libCount, 0),
        input.rows.reduce((s, r) => s + r.justifiedCount, 0),
    ];

    const body = [
        ...input.rows.map(r => [
            r.workerName,
            r.rut,
            r.section,
            ...r.dayCodes,
            r.presentCount,
            r.lateCount,
            r.absentCount,
            r.libCount,
            r.justifiedCount,
        ]),
        totalRow,
    ];

    const firstDayColIdx = 3;
    const lastDayColIdx = 3 + input.dayHeaders.length - 1;
    const columnStyles: Record<number, { cellWidth?: number; halign?: 'left' | 'center' | 'right'; fontStyle?: 'bold' | 'normal' }> = {
        0: { cellWidth: 32, fontStyle: 'bold', halign: 'left' },
        1: { cellWidth: 19, halign: 'left' },
        2: { cellWidth: 18, halign: 'left' },
    };
    for (let c = firstDayColIdx; c <= lastDayColIdx; c++) {
        columnStyles[c] = { cellWidth: 5.9, halign: 'center' };
    }
    for (let c = lastDayColIdx + 1; c <= lastDayColIdx + 5; c++) {
        columnStyles[c] = { cellWidth: 7.4, halign: 'center', fontStyle: 'bold' };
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
            fontSize: 6.2,
            cellPadding: 0.9,
        },
        styles: {
            fontSize: 6.1,
            cellPadding: 0.8,
            lineColor: [203, 213, 225],
            lineWidth: 0.15,
            overflow: 'ellipsize',
        },
        columnStyles,
        didParseCell: (data) => {
            if (data.section !== 'body') return;
            const isTotalRow = data.row.index === body.length - 1;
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
        doc.text(`Página ${i} de ${pageCount} · ${companyName} · Carta Gantt ${input.monthPrefix}`, 148.5, 204, { align: 'center' });
    }

    doc.save(`Carta_Gantt_${input.monthPrefix}.pdf`);
};