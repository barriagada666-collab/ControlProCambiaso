import { Worker, AttendanceData } from '../types/domain';
import { STATUS_CONFIG, APP_CONFIG } from '../config/appConfig';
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
    doc.setFillColor(67, 56, 202); // Indigo 700
    doc.rect(0, 0, 210, 30, 'F');
    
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
            const conf = STATUS_CONFIG[record.status];
            statusLabel = conf ? conf.label : record.status;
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
            fillColor: [67, 56, 202], 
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
                const text = data.cell.raw;
                if (text === 'Ausente') data.cell.styles.textColor = [220, 38, 38];
                else if (text === 'Presente') data.cell.styles.textColor = [5, 150, 105];
                else if (text === 'Atraso') data.cell.styles.textColor = [217, 119, 6];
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