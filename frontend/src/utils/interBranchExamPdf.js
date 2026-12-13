const loadImageDataUrl = async (src) => {
  if (!src) return null
  try {
    const response = await fetch(src)
    const blob = await response.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

const imageFormat = (dataUrl) => (String(dataUrl).startsWith('data:image/jpeg') ? 'JPEG' : 'PNG')

const formatPercent = (value) => (value == null ? '—' : `${value}%`)

export async function downloadInterBranchExamPdf({ schoolName, logoSrc, campusLabels, examColumns, rows, printedAt }) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const autoTable = autoTableModule.autoTable || autoTableModule.default
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const margin = 8

  const logo = await loadImageDataUrl(logoSrc)
  if (logo) {
    try {
      doc.addImage(logo, imageFormat(logo), margin, 7, 14, 14)
    } catch {
      // Unsupported logo formats are left out of the PDF.
    }
  }

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text(String(schoolName || '').toUpperCase(), pageWidth / 2, 12, { align: 'center' })
  doc.setFontSize(10)
  doc.text('Inter-branch Top Students', pageWidth / 2, 17.5, { align: 'center' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.text(campusLabels.join('  ·  '), pageWidth / 2, 22, { align: 'center', maxWidth: pageWidth - 70 })
  doc.text(printedAt, pageWidth - margin, 12, { align: 'right' })
  doc.text(`Students: ${rows.length}`, pageWidth - margin, 17, { align: 'right' })

  autoTable(doc, {
    startY: 27,
    margin: { left: margin, right: margin },
    head: [['#', 'Campus', 'Class', 'Reg no.', 'Student Name', ...examColumns, 'Overall']],
    body: rows.map((row, index) => [
      index + 1,
      row.campusLabel,
      row.className,
      row.regId,
      row.studentName,
      ...row.percentages.map(formatPercent),
      formatPercent(row.overall),
    ]),
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.4, textColor: 20, lineColor: 0, lineWidth: 0.15 },
    headStyles: { fillColor: [217, 217, 217], textColor: 0, fontStyle: 'bold', halign: 'center' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      3: { halign: 'center' },
      4: { cellWidth: 'auto' },
    },
    didParseCell: (data) => {
      if (data.section !== 'body') return
      const firstPercentColumn = 5
      if (data.column.index >= firstPercentColumn) data.cell.styles.halign = 'center'
      if (data.column.index === firstPercentColumn + examColumns.length) data.cell.styles.fontStyle = 'bold'
    },
    didDrawPage: () => {
      const pageHeight = doc.internal.pageSize.getHeight()
      doc.setFontSize(7.5)
      doc.text(`Page ${doc.getNumberOfPages()}`, pageWidth - margin, pageHeight - 4, { align: 'right' })
    },
  })

  const stamp = new Date().toISOString().slice(0, 10)
  doc.save(`inter-branch-top-students-${stamp}.pdf`)
}
