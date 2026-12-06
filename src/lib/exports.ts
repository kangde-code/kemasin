import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {DailyJournalEntry, GardenState, GrowthStage} from '../types/garden';

export interface JournalPhotoAttachment {
  id: string;
  journalId?: string;
  imageUrl: string;
  date: string;
  dayName: string;
  weekNumber: number;
  plantName: string;
  stage: GrowthStage;
  recorderName: string;
  petugasLabel: string;
  condition: string;
  caption: string;
  verifiedByAdvisor: boolean;
  supervisorInitials: string;
  instagramUrl: string;
}

export function collectJournalPhotoAttachments(
  state: GardenState,
  monthFilter?: string,
): JournalPhotoAttachment[] {
  const activeMonth = monthFilter && monthFilter !== 'ALL' ? monthFilter : null;
  const photoMap = new Map(state.photos.map((p) => [p.id, p]));
  const plantNameMap = new Map(state.plants.map((p) => [p.id, p.name]));
  const usedPhotoIds = new Set<string>();
  const attachments: JournalPhotoAttachment[] = [];

  for (const j of state.journals) {
    if (activeMonth && !j.date.startsWith(activeMonth)) continue;

    let photo = j.photoId ? photoMap.get(j.photoId) : undefined;
    if (!photo && j.documented) {
      photo = state.photos.find(
        (p) =>
          !usedPhotoIds.has(p.id) &&
          p.date === j.date &&
          p.weekNumber === j.weekNumber &&
          Boolean(p.imageUrl),
      );
    }

    if (photo && photo.imageUrl) {
      usedPhotoIds.add(photo.id);
      attachments.push({
        id: photo.id,
        journalId: j.id,
        imageUrl: photo.imageUrl,
        date: j.date || photo.date,
        dayName: j.dayName || '-',
        weekNumber: j.weekNumber || photo.weekNumber,
        plantName: plantNameMap.get(j.plantId) ?? j.plantId,
        stage: j.stage || photo.stage,
        recorderName: j.recorderName || photo.officer || j.petugas[0] || '-',
        petugasLabel: j.petugas.join(', ') || photo.officer || '-',
        condition: j.condition || '-',
        caption: photo.caption || j.condition || 'Dokumentasi kegiatan jurnal',
        verifiedByAdvisor: photo.verifiedByAdvisor,
        supervisorInitials: j.supervisorInitials || '',
        instagramUrl: photo.instagramUrl || '',
      });
    }
  }

  for (const p of state.photos) {
    if (usedPhotoIds.has(p.id) || !p.imageUrl) continue;
    if (activeMonth && !p.date.startsWith(activeMonth)) continue;
    const matchedJournal = state.journals.find(
      (j) => j.date === p.date && j.weekNumber === p.weekNumber,
    );
    attachments.push({
      id: p.id,
      ...(matchedJournal ? {journalId: matchedJournal.id} : {}),
      imageUrl: p.imageUrl,
      date: p.date,
      dayName: matchedJournal?.dayName || '-',
      weekNumber: p.weekNumber,
      plantName: matchedJournal
        ? (plantNameMap.get(matchedJournal.plantId) ?? matchedJournal.plantId)
        : 'Kebun IRMA',
      stage: p.stage,
      recorderName: p.officer || matchedJournal?.recorderName || '-',
      petugasLabel: matchedJournal?.petugas.join(', ') || p.officer || '-',
      condition: matchedJournal?.condition || '-',
      caption: p.caption || 'Dokumentasi kegiatan kebun',
      verifiedByAdvisor: p.verifiedByAdvisor,
      supervisorInitials: matchedJournal?.supervisorInitials || '',
      instagramUrl: p.instagramUrl || '',
    });
  }

  return attachments.sort(
    (a, b) => a.date.localeCompare(b.date) || a.weekNumber - b.weekNumber,
  );
}

const EXCEL_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadExcelWorkbook(
  sheetName: string,
  rows: (string | number)[][],
  colWidths: number[],
  filename: string,
): void {
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet['!cols'] = colWidths.map((wch) => ({wch}));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  const buffer = XLSX.write(workbook, {bookType: 'xlsx', type: 'array'}) as ArrayBuffer;
  triggerDownload(new Blob([buffer], {type: EXCEL_MIME}), filename);
}

export function exportJournalsExcel(state: GardenState): void {
  const headers = [
    'Tanggal',
    'Hari',
    'Minggu Ke',
    'Tahap',
    'Tanaman',
    'Nama Pencatat',
    'Cuaca',
    'Siram Pagi',
    'Siram Sore',
    'Gulma',
    'Pupuk',
    'Hama',
    'Tinggi Sampel 1 (cm)',
    'Tinggi Sampel 2 (cm)',
    'Tinggi Sampel 3 (cm)',
    'Rata-rata Tinggi (cm)',
    'Jumlah Daun',
    'Kondisi Tanaman',
    'Masalah & Tindakan',
    'Petugas Piket',
    'Dokumentasi',
    'Lampiran Dokumentasi Jurnal',
    'Paraf Pembina',
  ];

  const plantNameMap = new Map(state.plants.map((p) => [p.id, p.name]));
  const photoMap = new Map(state.photos.map((p) => [p.id, p]));

  const rows: (string | number)[][] = state.journals.map((j) => {
    const avg = Number(((j.sample1Cm + j.sample2Cm + j.sample3Cm) / 3).toFixed(2));
    const attachedPhoto = j.photoId ? photoMap.get(j.photoId) : undefined;
    const photoDesc = attachedPhoto
      ? `[${attachedPhoto.verifiedByAdvisor ? 'Terverifikasi' : 'Menunggu Verifikasi'}] ${attachedPhoto.caption}`
      : '-';
    return [
      j.date,
      j.dayName,
      j.weekNumber,
      j.stage,
      plantNameMap.get(j.plantId) ?? j.plantId,
      j.recorderName || j.petugas[0] || '-',
      j.weather,
      j.activities.siramPagi ? 'Ya' : 'Tidak',
      j.activities.siramSore ? 'Ya' : 'Tidak',
      j.activities.gulma ? 'Ya' : 'Tidak',
      j.activities.pupuk ? 'Ya' : 'Tidak',
      j.activities.hama ? 'Ya' : 'Tidak',
      j.sample1Cm,
      j.sample2Cm,
      j.sample3Cm,
      avg,
      j.leafCount,
      j.condition,
      j.issueAndAction,
      j.petugas.join('; '),
      j.documented ? 'Sudah' : 'Belum',
      photoDesc,
      j.supervisorInitials || '-',
    ];
  });

  downloadExcelWorkbook(
    'Rekap Jurnal Harian',
    [headers, ...rows],
    [12, 10, 10, 18, 16, 22, 10, 11, 11, 8, 8, 8, 16, 16, 16, 16, 12, 22, 32, 28, 12, 36, 14],
    `rekap-jurnal-irma-${new Date().toISOString().slice(0, 10)}.xlsx`,
  );
}

export function exportHarvestsExcel(state: GardenState): void {
  const headers = [
    'Tanggal Panen',
    'Bulan',
    'Siklus',
    'Nama Tanaman',
    'Jumlah Tanaman Dipanen',
    'Berat Total (gram)',
    'Kualitas',
    'Pemanfaatan',
    'Petugas Panen',
    'Catatan',
  ];

  const rows: (string | number)[][] = state.harvests.map((h) => [
    h.date,
    h.monthKey,
    h.cycle,
    h.plantName,
    h.quantityPlants,
    h.weightGrams,
    h.quality,
    h.utilization,
    h.officer,
    h.notes,
  ]);

  const totalPlants = state.harvests.reduce((s, h) => s + h.quantityPlants, 0);
  const totalGrams = state.harvests.reduce((s, h) => s + h.weightGrams, 0);
  const summaryRow: (string | number)[] = [
    'TOTAL',
    '',
    '',
    '',
    totalPlants,
    totalGrams,
    '',
    '',
    '',
    '',
  ];

  downloadExcelWorkbook(
    'Catatan Panen',
    [headers, ...rows, summaryRow],
    [14, 10, 8, 18, 22, 18, 12, 14, 22, 36],
    `catatan-panen-irma-${new Date().toISOString().slice(0, 10)}.xlsx`,
  );
}

export function exportFinancesExcel(state: GardenState): void {
  const headers = [
    'Tanggal',
    'Uraian (Produk/Pembelian)',
    'Jumlah',
    'Harga Satuan (Rp)',
    'Pemasukan (Rp)',
    'Pengeluaran (Rp)',
    'Saldo Berjalan (Rp)',
    'Paraf Bendahara',
  ];

  let runningBalance = 0;
  let totalIncome = 0;
  let totalExpense = 0;
  const rows: (string | number)[][] = state.finances.map((f) => {
    runningBalance += f.income - f.expense;
    totalIncome += f.income;
    totalExpense += f.expense;
    return [
      f.date,
      f.description,
      f.quantity,
      f.unitPrice,
      f.income,
      f.expense,
      runningBalance,
      f.treasurerInitials,
    ];
  });

  const summaryRow: (string | number)[] = [
    'TOTAL',
    'Akumulasi Kas Kebun',
    '',
    '',
    totalIncome,
    totalExpense,
    runningBalance,
    '',
  ];

  downloadExcelWorkbook(
    'Kas Kebun IRMA',
    [headers, ...rows, summaryRow],
    [12, 34, 10, 18, 16, 16, 18, 16],
    `keuangan-kebun-irma-${new Date().toISOString().slice(0, 10)}.xlsx`,
  );
}

const LOGO_SCHOOL_URL = '/assets/aistudio/images__1__848b234c.jpg';
const LOGO_IRMA_URL = '/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png';

interface LoadedPdfImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

interface DualLogos {
  school: LoadedPdfImage | null;
  irma: LoadedPdfImage | null;
}

let cachedLogosPromise: Promise<DualLogos> | null = null;

function loadImageAsDataUrl(
  url: string,
  format: 'PNG' | 'JPEG',
  maxDimension = 1600,
): Promise<LoadedPdfImage | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined' || !url) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 6000);

    const finish = (val: LoadedPdfImage | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };

    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      try {
        const rawW = img.naturalWidth || img.width;
        const rawH = img.naturalHeight || img.height;
        if (!rawW || !rawH) {
          finish(null);
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(rawW, rawH));
        const w = Math.max(1, Math.round(rawW * scale));
        const h = Math.max(1, Math.round(rawH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        if (format === 'JPEG') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
        }
        ctx.drawImage(img, 0, 0, w, h);
        const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mime, 0.88);
        finish({dataUrl, format, width: w, height: h});
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function getDualLogos(): Promise<DualLogos> {
  if (!cachedLogosPromise) {
    cachedLogosPromise = Promise.all([
      loadImageAsDataUrl(LOGO_SCHOOL_URL, 'JPEG'),
      loadImageAsDataUrl(LOGO_IRMA_URL, 'PNG'),
    ]).then(([school, irma]) => ({school, irma}));
  }
  return cachedLogosPromise;
}

/**
 * Draw logo or photo inside a bounding box preserving native aspect ratio
 * and centering cleanly within the frame.
 */
function drawProportionalLogo(
  doc: jsPDF,
  logo: LoadedPdfImage | null,
  boxX: number,
  boxY: number,
  maxW: number,
  maxH: number,
  alignRight = false,
): void {
  if (!logo) return;
  const ratio = Math.min(maxW / logo.width, maxH / logo.height);
  const drawW = logo.width * ratio;
  const drawH = logo.height * ratio;
  const x = alignRight ? boxX + (maxW - drawW) : boxX + (maxW - drawW) / 2;
  const y = boxY + (maxH - drawH) / 2;
  doc.addImage(logo.dataUrl, logo.format, x, y, drawW, drawH, undefined, 'FAST');
}

function drawPortraitKopHeader(
  doc: jsPDF,
  logos: DualLogos,
  schoolName: string,
  orgLine: string,
  docTitle: string,
  subtitle: string,
  primaryGreen: [number, number, number],
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const logoTop = 10;
  const logoSize = 18.5;
  const logoGap = 7;
  const safeCenterWidth = Math.max(80, pageWidth - 2 * (marginX + logoSize + logoGap));
  const centerX = pageWidth / 2;

  drawProportionalLogo(doc, logos.school, marginX, logoTop, logoSize, logoSize, false);
  drawProportionalLogo(
    doc,
    logos.irma,
    pageWidth - marginX - logoSize,
    logoTop,
    logoSize,
    logoSize,
    true,
  );

  let cursorY = logoTop + 3.8;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  const schoolLines = doc.splitTextToSize(schoolName.toUpperCase(), safeCenterWidth) as string[];
  doc.text(schoolLines, centerX, cursorY, {align: 'center'});
  cursorY += schoolLines.length * 4 + 0.8;

  doc.setTextColor(...primaryGreen);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.8);
  const orgLines = doc.splitTextToSize(orgLine, safeCenterWidth) as string[];
  doc.text(orgLines, centerX, cursorY, {align: 'center'});
  cursorY += orgLines.length * 4.4 + 1.2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.2);
  const titleLines = doc.splitTextToSize(docTitle, safeCenterWidth) as string[];
  doc.text(titleLines, centerX, cursorY, {align: 'center'});
  cursorY += titleLines.length * 5 + 0.8;

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const subtitleLines = doc.splitTextToSize(subtitle, safeCenterWidth) as string[];
  doc.text(subtitleLines, centerX, cursorY, {align: 'center'});
  cursorY += subtitleLines.length * 3.6;

  const dividerY = Math.max(logoTop + logoSize + 2.5, cursorY + 1.5);
  doc.setDrawColor(...primaryGreen);
  doc.setLineWidth(0.7);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);
  doc.setLineWidth(0.25);
  doc.line(marginX, dividerY + 1.2, pageWidth - marginX, dividerY + 1.2);

  return dividerY + 6;
}

function drawLandscapeKopHeader(
  doc: jsPDF,
  logos: DualLogos,
  title: string,
  subtitle: string,
  primaryGreen: [number, number, number],
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const logoTop = 7.5;
  const logoSize = 13.5;
  const logoGap = 8;
  const safeCenterWidth = Math.max(120, pageWidth - 2 * (marginX + logoSize + logoGap));
  const centerX = pageWidth / 2;

  drawProportionalLogo(doc, logos.school, marginX, logoTop, logoSize, logoSize, false);
  drawProportionalLogo(
    doc,
    logos.irma,
    pageWidth - marginX - logoSize,
    logoTop,
    logoSize,
    logoSize,
    true,
  );

  let cursorY = logoTop + 4.8;

  doc.setTextColor(...primaryGreen);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  const titleLines = doc.splitTextToSize(title, safeCenterWidth) as string[];
  doc.text(titleLines, centerX, cursorY, {align: 'center'});
  cursorY += titleLines.length * 4.8 + 0.8;

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  const subtitleLines = doc.splitTextToSize(subtitle, safeCenterWidth) as string[];
  doc.text(subtitleLines, centerX, cursorY, {align: 'center'});
  cursorY += subtitleLines.length * 3.8;

  const dividerY = Math.max(logoTop + logoSize + 2, cursorY + 1.5);
  doc.setDrawColor(...primaryGreen);
  doc.setLineWidth(0.5);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);

  return dividerY + 4.8;
}

export async function exportMonthlyProgressPdf(
  state: GardenState,
  selectedMonth = '2026-11',
): Promise<void> {
  const logos = await getDualLogos();
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const primaryGreen: [number, number, number] = [22, 101, 52];

  const headerNextY = drawPortraitKopHeader(
    doc,
    logos,
    state.metadata.schoolName,
    'IKATAN REMAJA MASJID (IRMA) NURUL IHSAN',
    'LAPORAN PROGRES BULANAN KEBUN EKSKUL',
    `Periode: ${selectedMonth} | Lokasi: ${state.metadata.locationName} | ${state.metadata.academicYear}`,
    primaryGreen,
  );

  let sectionY = headerNextY + 2;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Ringkasan Eksekutif & Kepengurusan', 14, sectionY);
  sectionY += 6.5;

  const monthHarvests = state.harvests.filter(
    (h) => h.monthKey === selectedMonth || selectedMonth === 'ALL',
  );
  const totalGrams = monthHarvests.reduce((acc, h) => acc + h.weightGrams, 0);
  const totalPlantsHarvested = monthHarvests.reduce((acc, h) => acc + h.quantityPlants, 0);
  const totalIncome = state.finances.reduce((acc, f) => acc + f.income, 0);
  const totalExpense = state.finances.reduce((acc, f) => acc + f.expense, 0);
  const balance = totalIncome - totalExpense;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const summaryLines = [
    `Pembina: ${state.metadata.advisors.join('; ')}`,
    `Koordinator: ${state.metadata.coordinator}`,
    `Total Jurnal Tercatat: ${state.journals.length} entri | Panen Periode (${selectedMonth}): ${(
      totalGrams / 1000
    ).toFixed(2)} kg (${totalPlantsHarvested} tanaman)`,
    `Kas Kebun: Pemasukan Rp ${totalIncome.toLocaleString('id-ID')} | Pengeluaran Rp ${totalExpense.toLocaleString(
      'id-ID',
    )} | Saldo Rp ${balance.toLocaleString('id-ID')}`,
  ];
  for (const line of summaryLines) {
    const wrapped = doc.splitTextToSize(line, 182) as string[];
    doc.text(wrapped, 14, sectionY);
    sectionY += wrapped.length * 4.6 + 0.8;
  }

  sectionY += 3.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('2. Rekap Pertumbuhan Tanaman Sampel', 14, sectionY);

  autoTable(doc, {
    startY: sectionY + 3,
    head: [['Tanggal', 'Minggu', 'Tahap', 'Sampel 1-3 (cm)', 'Rata2', 'Daun', 'Kondisi & Tindakan']],
    body: state.journals.map((j) => {
      const avg = ((j.sample1Cm + j.sample2Cm + j.sample3Cm) / 3).toFixed(1);
      return [
        j.date,
        `M-${j.weekNumber}`,
        j.stage,
        `${j.sample1Cm} / ${j.sample2Cm} / ${j.sample3Cm}`,
        `${avg} cm`,
        String(j.leafCount),
        `${j.condition}. ${j.issueAndAction}`,
      ];
    }),
    styles: {fontSize: 8, cellPadding: 2},
    headStyles: {fillColor: [22, 101, 52]},
  });

  const afterGrowthY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('3. Catatan Hasil Panen', 14, afterGrowthY);

  autoTable(doc, {
    startY: afterGrowthY + 3,
    head: [['Tanggal', 'Siklus', 'Tanaman', 'Jumlah', 'Berat (g)', 'Kualitas', 'Pemanfaatan', 'Petugas']],
    body: monthHarvests.map((h) => [
      h.date,
      String(h.cycle),
      h.plantName,
      String(h.quantityPlants),
      String(h.weightGrams),
      h.quality,
      h.utilization,
      h.officer,
    ]),
    styles: {fontSize: 8, cellPadding: 2},
    headStyles: {fillColor: [21, 128, 61]},
  });

  const afterHarvestY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 9;
  const pageHeight = doc.internal.pageSize.getHeight();
  const journalPhotos = collectJournalPhotoAttachments(state, selectedMonth);
  const loadedJournalPhotos = await Promise.all(
    journalPhotos.map((att) => loadImageAsDataUrl(att.imageUrl, 'JPEG', 1200)),
  );

  let cursorY = afterHarvestY > pageHeight - 36 ? (doc.addPage(), 20) : afterHarvestY;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('4. Lampiran Dokumentasi Jurnal', 14, cursorY);
  cursorY += 5.5;

  if (journalPhotos.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Belum ada foto dokumentasi jurnal yang tercatat pada periode ini.',
      14,
      cursorY + 2,
    );
    cursorY += 10;
  } else {
    const cardW = 88;
    const cardH = 73;
    const colGap = 6;
    const rowGap = 5.5;

    for (let i = 0; i < journalPhotos.length; i += 2) {
      if (cursorY + cardH > pageHeight - 18) {
        doc.addPage();
        cursorY = 18;
      }

      for (let col = 0; col < 2 && i + col < journalPhotos.length; col += 1) {
        const idx = i + col;
        const att = journalPhotos[idx];
        const loadedImg = loadedJournalPhotos[idx];
        const cardX = 14 + col * (cardW + colGap);

        doc.setDrawColor(203, 213, 225);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(cardX, cursorY, cardW, cardH, 2, 2, 'FD');

        const photoBoxX = cardX + 3;
        const photoBoxY = cursorY + 3;
        const photoBoxW = cardW - 6;
        const photoBoxH = 42;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.rect(photoBoxX, photoBoxY, photoBoxW, photoBoxH, 'FD');

        if (loadedImg) {
          drawProportionalLogo(doc, loadedImg, photoBoxX + 1, photoBoxY + 1, photoBoxW - 2, photoBoxH - 2, false);
        } else {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(7.5);
          doc.setTextColor(148, 163, 184);
          doc.text('Foto tidak tersedia', photoBoxX + photoBoxW / 2, photoBoxY + photoBoxH / 2, {
            align: 'center',
          });
        }

        const textStartY = photoBoxY + photoBoxH + 4.5;
        doc.setTextColor(22, 101, 52);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        const headerLine = `${att.date} • M-${att.weekNumber} • ${att.plantName}`;
        doc.text(doc.splitTextToSize(headerLine, cardW - 6).slice(0, 1), cardX + 3, textStartY);

        const statusStr = att.supervisorInitials
          ? `Paraf (${att.supervisorInitials})`
          : att.verifiedByAdvisor
            ? 'Terverifikasi'
            : 'Belum Paraf';
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.text(
          doc.splitTextToSize(`${att.stage} | ${att.recorderName} | ${statusStr}`, cardW - 6).slice(0, 1),
          cardX + 3,
          textStartY + 4,
        );

        doc.setTextColor(15, 23, 42);
        doc.setFontSize(7.4);
        const captionLines = (doc.splitTextToSize(att.caption, cardW - 6) as string[]).slice(0, 3);
        doc.text(captionLines, cardX + 3, textStartY + 8.5);
      }

      cursorY += cardH + rowGap;
    }
  }

  const signY = cursorY + 4 > pageHeight - 54 ? (doc.addPage(), 22) : cursorY + 4;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('5. Refleksi Nilai Panca Waluya & Pengesahan', 14, signY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const reflectionLines = doc.splitTextToSize(
    `Cageur: ${state.cycleReflection.cageur} | Bageur: ${state.cycleReflection.bageur} | Nilai Islam: ${state.cycleReflection.nilaiIslam}`,
    182,
  );
  doc.text(reflectionLines, 14, signY + 6);

  const footerSignY = signY + 24;
  doc.setFontSize(9);
  doc.text('Koordinator Kebun Ekskul,', 14, footerSignY);
  doc.text(`Ciamis, ${new Date().toLocaleDateString('id-ID')}`, 132, footerSignY);
  doc.text('Pembina IRMA Nurul Ihsan,', 132, footerSignY + 5);

  doc.setFont('helvetica', 'bold');
  doc.text('Rifqii Nadhir Fairuz Nurfajar', 14, footerSignY + 22);
  doc.text('Dede Suherman, S.Kom.', 132, footerSignY + 22);

  doc.save(`Laporan-Bulanan-Kebun-IRMA-${selectedMonth}.pdf`);
}

function addJournalFooter(doc: jsPDF, pageNum: number) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Jurnal Harian Kebun Ekskul IRMA Nurul Ihsan • SMA Negeri 2 Ciamis • Hal. ${pageNum}`,
    w / 2,
    h - 8,
    {
      align: 'center',
    },
  );
}

export async function exportOfficialJournalPdf(state: GardenState): Promise<void> {
  const logos = await getDualLogos();

  // Page 1: Portrait A4 Cover, Official Dual-Logo Kop Surat, Instructions & Picket Schedule
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const primaryGreen: [number, number, number] = [43, 93, 42];
  const softGreen: [number, number, number] = [232, 240, 229];

  const coverStartY = drawPortraitKopHeader(
    doc,
    logos,
    state.metadata.schoolName,
    'IKATAN REMAJA MASJID (IRMA) NURUL IHSAN',
    'JURNAL HARIAN KEBUN EKSKUL',
    `Aksi Ekologi ${state.metadata.clubName} • Tahun Pelajaran ${state.metadata.academicYear}`,
    primaryGreen,
  );

  const primaryPlants = state.plants.map((p) => `${p.name} (${p.latinName})`).join(', ');
  const latestCycle = state.plants[0]?.cycleNumber ?? 1;
  const plantedDate = state.plants[0]?.plantedDate ?? '-';
  const latestRecorder =
    state.weeklyReports[0]?.recorderName ||
    state.journals[state.journals.length - 1]?.recorderName ||
    state.metadata.secretary;

  autoTable(doc, {
    startY: coverStartY,
    theme: 'grid',
    styles: {fontSize: 8.8, cellPadding: 2, lineColor: [180, 195, 175], textColor: [15, 23, 42]},
    columnStyles: {
      0: {fillColor: softGreen, fontStyle: 'bold', cellWidth: 46},
      1: {cellWidth: 136},
    },
    body: [
      ['Ekstrakurikuler', state.metadata.clubName],
      ['Tanaman', primaryPlants],
      ['Lokasi tanam', state.metadata.locationName],
      ['Siklus ke-', `Siklus ke-${latestCycle}   |   Tanggal mulai tanam: ${plantedDate}`],
      ['Pembina', state.metadata.advisors.join('; ')],
      ['Koordinator', state.metadata.coordinator],
      ['Pencatat data / laporan', `${state.metadata.secretary} (${latestRecorder})`],
      ['Pencatat keuangan', state.metadata.treasurer],
      ['Konten Instagram', state.metadata.instagramTeam],
    ],
  });

  const afterIdY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 6.5;
  doc.setTextColor(...primaryGreen);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Petunjuk Pengisian', 14, afterIdY);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  const rules = [
    '1. Jurnal diisi petugas piket setiap hari setelah menyiram sore melalui aplikasi atau formulir cetak.',
    '2. Centang kegiatan yang dikerjakan (siram pagi/sore, gulma, pupuk, hama) dan kondisi cuaca hari itu.',
    '3. Ukur tinggi 3 tanaman sampel (cm) dan hitung jumlah daunnya secara konsisten.',
    '4. Tulis masalah yang ditemukan (daun layu, berlubang, menguning, ada hama) beserta tindakan yang dilakukan.',
    '5. Tandai kolom Dok. bila kegiatan hari itu sudah difoto atau direkam untuk unggahan Instagram mingguan.',
    '6. Setiap Jumat, Sekretaris/Pencatat memindahkan data ke Rekap Pertumbuhan dan meminta paraf pembina.',
    '7. Bendahara mencatat setiap pengeluaran dan penjualan pada lembar Catatan Produk dan Penjualan.',
  ];
  let ruleY = afterIdY + 4.8;
  rules.forEach((line) => {
    const wrapped = doc.splitTextToSize(line, 182);
    doc.text(wrapped, 14, ruleY);
    ruleY += wrapped.length * 4;
  });

  doc.setTextColor(...primaryGreen);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Jadwal Piket Kebun', 14, ruleY + 3.5);

  autoTable(doc, {
    startY: ruleY + 6.5,
    theme: 'grid',
    head: [['Hari', 'Petugas Piket']],
    body: [
      ...state.picketSchedule
        .filter((p) => p.day !== 'Sabtu' && p.day !== 'Minggu')
        .map((p) => [p.day, p.members.join(', ')]),
      ['Sabtu/Minggu/Libur', 'Petugas sukarela yang ditunjuk Ketua Umum'],
    ],
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 9},
    styles: {fontSize: 8.4, cellPadding: 2, lineColor: [180, 195, 175], textColor: [15, 23, 42]},
    columnStyles: {0: {fontStyle: 'bold', cellWidth: 38}},
  });

  const afterPicketY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 5.5;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Sebelum bekerja, petugas membaca basmalah. Ingat: tanaman yang dimakan manusia atau hewan bernilai sedekah bagi penanamnya (HR. Bukhari dan Muslim).',
    105,
    afterPicketY,
    {align: 'center', maxWidth: 180},
  );

  let pageCounter = 1;
  addJournalFooter(doc, pageCounter);

  // Weekly Pages (Landscape A4)
  const weekNumbers = Array.from(
    new Set([
      ...state.journals.map((j) => j.weekNumber),
      ...state.weeklyReports.map((w) => w.weekNumber),
    ]),
  ).sort((a, b) => a - b);

  if (weekNumbers.length === 0) weekNumbers.push(1);

  const dayRowsOrder = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu/Minggu'];
  const allStages: GrowthStage[] = [
    'Persiapan',
    'Semai',
    'Pindah tanam',
    'Pemeliharaan',
    'Panen',
    'Pengolahan/Pemasaran',
  ];

  for (const weekNum of weekNumbers) {
    pageCounter += 1;
    doc.addPage('a4', 'landscape');

    const weekJournals = state.journals.filter((j) => j.weekNumber === weekNum);
    const weekReport = state.weeklyReports.find((r) => r.weekNumber === weekNum);
    const weekPhotos = state.photos.filter((p) => p.weekNumber === weekNum);

    const activeStages = new Set(weekJournals.map((j) => j.stage));
    const stageStr = allStages
      .map((s) => `${activeStages.has(s) ? '[v]' : '[ ]'} ${s}`)
      .join('  ');

    const minDate = weekJournals[0]?.date ?? '-';
    const maxDate = weekJournals[weekJournals.length - 1]?.date ?? '-';
    const dateRangeLabel =
      weekReport?.dateRange ||
      (minDate !== '-' ? `${minDate} s.d. ${maxDate}` : '.........................');

    const weekHeaderNextY = drawLandscapeKopHeader(
      doc,
      logos,
      `JURNAL HARIAN KEBUN EKSKUL — MINGGU KE-${weekNum}`,
      `${state.metadata.schoolName} • ${state.metadata.clubName} • ${state.metadata.academicYear}`,
      primaryGreen,
    );

    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const metaTextLines = doc.splitTextToSize(
      `Tanggal: ${dateRangeLabel}     Tahap: ${stageStr}`,
      doc.internal.pageSize.getWidth() - 28,
    ) as string[];
    doc.text(metaTextLines, 14, weekHeaderNextY);
    const weekTableStartY = weekHeaderNextY + metaTextLines.length * 3.8 + 1.8;

    const rowsByDay = dayRowsOrder.map((dayLabel, idx) => {
      const match: DailyJournalEntry | undefined = weekJournals.find((j) => {
        if (dayLabel === 'Sabtu/Minggu') {
          return j.dayName === 'Sabtu' || j.dayName === 'Minggu';
        }
        return j.dayName === dayLabel;
      });

      if (!match) {
        return [
          String(idx + 1),
          `${dayLabel},\n................`,
          '',
          '[ ] Cerah\n[ ] Berawan\n[ ] Hujan',
          '[ ] Siram pagi  [ ] Siram sore\n[ ] Gulma  [ ] Pupuk  [ ] Hama',
          '',
          '',
          '',
          '',
          '[ ]',
          '',
        ];
      }

      const avgHeight = ((match.sample1Cm + match.sample2Cm + match.sample3Cm) / 3).toFixed(1);
      const cuacaStr = ['Cerah', 'Berawan', 'Hujan']
        .map((c) => `${match.weather === c ? '[v]' : '[ ]'} ${c}`)
        .join('\n');
      const kegStr = [
        `${match.activities.siramPagi ? '[v]' : '[ ]'} Siram pagi`,
        `${match.activities.siramSore ? '[v]' : '[ ]'} Siram sore`,
        `${match.activities.gulma ? '[v]' : '[ ]'} Gulma`,
        `${match.activities.pupuk ? '[v]' : '[ ]'} Pupuk`,
        `${match.activities.hama ? '[v]' : '[ ]'} Hama`,
      ];
      const kegiatanFormatted = `${kegStr[0]}  ${kegStr[1]}\n${kegStr[2]}  ${kegStr[3]}  ${kegStr[4]}`;

      return [
        String(idx + 1),
        `${dayLabel},\n${match.date}`,
        match.petugas.join(', '),
        cuacaStr,
        kegiatanFormatted,
        avgHeight,
        String(match.leafCount),
        match.condition,
        match.issueAndAction,
        match.documented ? '[v]' : '[ ]',
        match.supervisorInitials || '',
      ];
    });

    autoTable(doc, {
      startY: weekTableStartY,
      theme: 'grid',
      head: [
        [
          'No',
          'Hari / Tanggal',
          'Petugas Piket',
          'Cuaca',
          'Kegiatan',
          'Tinggi\n(cm)',
          'Jml\nDaun',
          'Kondisi\nTanaman',
          'Masalah dan Tindakan',
          'Dok.',
          'Paraf',
        ],
      ],
      body: rowsByDay,
      headStyles: {
        fillColor: primaryGreen,
        textColor: [255, 255, 255],
        fontSize: 7.8,
        halign: 'center',
        valign: 'middle',
      },
      styles: {
        fontSize: 7.4,
        cellPadding: 1.8,
        lineColor: [165, 185, 160],
        textColor: [15, 23, 42],
        valign: 'top',
      },
      columnStyles: {
        0: {cellWidth: 8, halign: 'center'},
        1: {cellWidth: 25},
        2: {cellWidth: 36},
        3: {cellWidth: 22},
        4: {cellWidth: 50},
        5: {cellWidth: 15, halign: 'center'},
        6: {cellWidth: 13, halign: 'center'},
        7: {cellWidth: 28},
        8: {cellWidth: 46},
        9: {cellWidth: 12, halign: 'center'},
        10: {cellWidth: 14, halign: 'center'},
      },
    });

    const afterWeekY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(
      'Refleksi minggu ini (apa yang dipelajari dan nilai Panca Waluya yang tampak):',
      14,
      afterWeekY,
    );
    const reflText =
      weekReport?.pancaWaluyaReflection ||
      '..........................................................................................................................................................................................';
    const reflWrapped = doc.splitTextToSize(reflText, 210);
    doc.text(reflWrapped, 14, afterWeekY + 4.5);

    const igLink = weekReport?.instagramLink || weekPhotos[0]?.instagramUrl || '-';
    const recorderInfo =
      weekReport?.recorderName || weekJournals[0]?.recorderName || state.metadata.secretary;
    const weekAttachedPhotoCount = weekJournals.filter((j) => Boolean(j.photoId)).length || weekPhotos.length;
    doc.text(`Tautan unggahan Instagram: ${igLink}`, 14, afterWeekY + 15.5);
    doc.text(
      `Nama Pencatat Laporan: ${recorderInfo}${
        weekAttachedPhotoCount > 0
          ? `   |   Lampiran minggu ini: ${weekAttachedPhotoCount} foto di bagian Lampiran Dokumentasi Jurnal`
          : ''
      }`,
      14,
      afterWeekY + 20,
    );

    doc.text('Mengetahui,', 250, afterWeekY + 2, {align: 'center'});
    doc.text('Pembina', 250, afterWeekY + 6.5, {align: 'center'});
    doc.text('(.......................................)', 250, afterWeekY + 20, {align: 'center'});

    addJournalFooter(doc, pageCounter);
  }

  // Page: Rekap Pertumbuhan Mingguan
  pageCounter += 1;
  doc.addPage('a4', 'landscape');
  const growthStartY = drawLandscapeKopHeader(
    doc,
    logos,
    'REKAP PERTUMBUHAN MINGGUAN',
    'Diisi Sekretaris/Pencatat setiap Jumat berdasarkan data pengukuran tinggi sampel (cm) dan jumlah daun',
    primaryGreen,
  );

  autoTable(doc, {
    startY: growthStartY,
    theme: 'grid',
    head: [
      [
        'Minggu ke-',
        'Tanggal Pengukuran',
        'Tinggi Sampel 1 (cm)',
        'Tinggi Sampel 2 (cm)',
        'Tinggi Sampel 3 (cm)',
        'Rata-rata Jumlah Daun',
        'Kondisi Umum',
        'Keterangan',
      ],
    ],
    body: state.journals.map((j) => [
      String(j.weekNumber),
      j.date,
      String(j.sample1Cm),
      String(j.sample2Cm),
      String(j.sample3Cm),
      String(j.leafCount),
      j.condition,
      j.issueAndAction,
    ]),
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 8.5, halign: 'center'},
    styles: {fontSize: 8.5, cellPadding: 2.4, lineColor: [165, 185, 160], textColor: [15, 23, 42]},
    columnStyles: {
      0: {halign: 'center', cellWidth: 22},
      1: {halign: 'center', cellWidth: 34},
      2: {halign: 'center', cellWidth: 28},
      3: {halign: 'center', cellWidth: 28},
      4: {halign: 'center', cellWidth: 28},
      5: {halign: 'center', cellWidth: 30},
    },
  });
  addJournalFooter(doc, pageCounter);

  // Page: Catatan Panen
  pageCounter += 1;
  doc.addPage('a4', 'landscape');
  const harvestStartY = drawLandscapeKopHeader(
    doc,
    logos,
    'CATATAN PANEN',
    'Panen pagi hari dengan alat bersih, lalu cuci, tiriskan, timbang, dan catat',
    primaryGreen,
  );

  autoTable(doc, {
    startY: harvestStartY,
    theme: 'grid',
    head: [
      [
        'Tanggal Panen',
        'Siklus',
        'Tanaman',
        'Jumlah Tanaman Dipanen',
        'Berat Total (gram)',
        'Kualitas (Baik/Sedang/Kurang)',
        'Pemanfaatan (dijual/dibagikan/diolah)',
        'Petugas Panen',
      ],
    ],
    body: state.harvests.map((h) => [
      h.date,
      String(h.cycle),
      h.plantName,
      String(h.quantityPlants),
      String(h.weightGrams),
      h.quality,
      h.utilization,
      h.officer,
    ]),
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 8.5, halign: 'center'},
    styles: {fontSize: 8.5, cellPadding: 2.4, lineColor: [165, 185, 160], textColor: [15, 23, 42]},
  });
  addJournalFooter(doc, pageCounter);

  // Page: Catatan Produk dan Penjualan
  pageCounter += 1;
  doc.addPage('a4', 'landscape');
  const financeStartY = drawLandscapeKopHeader(
    doc,
    logos,
    'CATATAN PRODUK DAN PENJUALAN',
    'Diisi Bendahara; hasil penjualan dipakai untuk membeli benih dan keperluan siklus berikutnya',
    primaryGreen,
  );

  let runningSaldo = 0;
  autoTable(doc, {
    startY: financeStartY,
    theme: 'grid',
    head: [
      [
        'Tanggal',
        'Uraian (produk/pembelian)',
        'Jumlah',
        'Harga Satuan (Rp)',
        'Pemasukan (Rp)',
        'Pengeluaran (Rp)',
        'Saldo (Rp)',
        'Paraf Bendahara',
      ],
    ],
    body: state.finances.map((f) => {
      runningSaldo += f.income - f.expense;
      return [
        f.date,
        f.description,
        String(f.quantity),
        f.unitPrice.toLocaleString('id-ID'),
        f.income > 0 ? f.income.toLocaleString('id-ID') : '-',
        f.expense > 0 ? f.expense.toLocaleString('id-ID') : '-',
        runningSaldo.toLocaleString('id-ID'),
        f.treasurerInitials,
      ];
    }),
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 8.5, halign: 'center'},
    styles: {fontSize: 8.5, cellPadding: 2.4, lineColor: [165, 185, 160], textColor: [15, 23, 42]},
  });
  addJournalFooter(doc, pageCounter);

  // Page: Log Unggahan Instagram Mingguan
  pageCounter += 1;
  doc.addPage('a4', 'landscape');
  const igStartY = drawLandscapeKopHeader(
    doc,
    logos,
    'LOG UNGGAHAN INSTAGRAM MINGGUAN',
    'Unggah minimal 1 kali per minggu ke Instagram kelas/IRMA dan tandai akun Instagram sekolah',
    primaryGreen,
  );

  autoTable(doc, {
    startY: igStartY,
    theme: 'grid',
    head: [
      [
        'Minggu ke-',
        'Tanggal Unggah',
        'Tahap Kegiatan',
        'Jenis Konten (foto/video/reels)',
        'Petugas Konten',
        'Diperiksa Pembina',
        'Tautan Unggahan',
      ],
    ],
    body: state.photos.map((p) => [
      String(p.weekNumber),
      p.date,
      p.stage,
      p.contentType,
      p.officer,
      p.verifiedByAdvisor ? '[v] Sudah' : '[ ] Belum',
      p.instagramUrl || '-',
    ]),
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 8.5, halign: 'center'},
    styles: {fontSize: 8.5, cellPadding: 2.4, lineColor: [165, 185, 160], textColor: [15, 23, 42]},
  });

  // Lampiran Dokumentasi Jurnal
  const allJournalPhotos = collectJournalPhotoAttachments(state);
  if (allJournalPhotos.length === 0) {
    const afterIgY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 8;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.4);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Lampiran Dokumentasi Jurnal: Belum ada foto dokumentasi yang diunggah melalui input jurnal.',
      14,
      Math.min(afterIgY, 188),
    );
    addJournalFooter(doc, pageCounter);
  } else {
    addJournalFooter(doc, pageCounter);
    const loadedOfficialPhotos = await Promise.all(
      allJournalPhotos.map((att) => loadImageAsDataUrl(att.imageUrl, 'JPEG', 1200)),
    );

    const cardsPerPage = 4;
    const totalPhotoPages = Math.ceil(allJournalPhotos.length / cardsPerPage);
    const cardW = 130;
    const cardH = 74;
    const colGap = 9;
    const rowGap = 5.5;

    for (let pageIdx = 0; pageIdx < totalPhotoPages; pageIdx += 1) {
      pageCounter += 1;
      doc.addPage('a4', 'landscape');
      const photoGridStartY = drawLandscapeKopHeader(
        doc,
        logos,
        `LAMPIRAN DOKUMENTASI JURNAL${
          totalPhotoPages > 1 ? ` (${pageIdx + 1}/${totalPhotoPages})` : ''
        }`,
        `Lampiran Dokumentasi Jurnal • ${state.metadata.schoolName} • ${state.metadata.clubName} (${allJournalPhotos.length} dokumentasi)`,
        primaryGreen,
      );

      const startIdx = pageIdx * cardsPerPage;
      for (let slot = 0; slot < cardsPerPage && startIdx + slot < allJournalPhotos.length; slot += 1) {
        const idx = startIdx + slot;
        const att = allJournalPhotos[idx];
        const loadedImg = loadedOfficialPhotos[idx];
        const col = slot % 2;
        const row = Math.floor(slot / 2);
        const cardX = 14 + col * (cardW + colGap);
        const cardY = photoGridStartY + row * (cardH + rowGap);

        doc.setDrawColor(180, 195, 175);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(cardX, cardY, cardW, cardH, 2, 2, 'FD');

        const photoBoxX = cardX + 3;
        const photoBoxY = cardY + 2.8;
        const photoBoxW = cardW - 6;
        const photoBoxH = 46;
        doc.setFillColor(248, 250, 249);
        doc.setDrawColor(220, 228, 220);
        doc.rect(photoBoxX, photoBoxY, photoBoxW, photoBoxH, 'FD');

        if (loadedImg) {
          drawProportionalLogo(
            doc,
            loadedImg,
            photoBoxX + 1,
            photoBoxY + 1,
            photoBoxW - 2,
            photoBoxH - 2,
            false,
          );
        } else {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184);
          doc.text('Foto tidak dapat dimuat', photoBoxX + photoBoxW / 2, photoBoxY + photoBoxH / 2, {
            align: 'center',
          });
        }

        const metaY = photoBoxY + photoBoxH + 4.5;
        doc.setTextColor(...primaryGreen);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        const headingStr = `Minggu ke-${att.weekNumber} • ${att.date} (${att.dayName}) • ${att.plantName}`;
        doc.text(doc.splitTextToSize(headingStr, cardW - 6).slice(0, 1), cardX + 3, metaY);

        const statusStr = att.supervisorInitials
          ? `Paraf Pembina (${att.supervisorInitials})`
          : att.verifiedByAdvisor
            ? 'Terverifikasi Pembina'
            : 'Menunggu Verifikasi';
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        const subMeta = `Tahap: ${att.stage} | Pencatat: ${att.recorderName} | ${statusStr}`;
        doc.text(doc.splitTextToSize(subMeta, cardW - 6).slice(0, 1), cardX + 3, metaY + 4.2);

        doc.setTextColor(15, 23, 42);
        doc.setFontSize(7.6);
        const capLines = (doc.splitTextToSize(att.caption, cardW - 6) as string[]).slice(0, 2);
        doc.text(capLines, cardX + 3, metaY + 8.6);
      }

      addJournalFooter(doc, pageCounter);
    }
  }

  // Page: Refleksi Akhir Siklus
  pageCounter += 1;
  doc.addPage('a4', 'landscape');
  const reflStartY = drawLandscapeKopHeader(
    doc,
    logos,
    'REFLEKSI AKHIR SIKLUS',
    `${state.metadata.schoolName} • Evaluasi Nilai Panca Waluya (Cageur, Bageur, Bener, Pinter, Singer) & Nilai Islam`,
    primaryGreen,
  );

  autoTable(doc, {
    startY: reflStartY,
    theme: 'grid',
    head: [['Pertanyaan Refleksi', 'Jawaban']],
    body: [
      ['Cageur: Bagaimana kegiatan kebun membuat kami lebih sehat?', state.cycleReflection.cageur],
      ['Bageur: Kepada siapa hasil panen kami bagikan?', state.cycleReflection.bageur],
      [
        'Bener: Apakah data pertumbuhan dan keuangan dicatat dengan jujur dan lengkap?',
        state.cycleReflection.bener,
      ],
      [
        'Pinter: Ilmu baru apa yang kami pelajari tentang budidaya dan pengolahan data?',
        state.cycleReflection.pinter,
      ],
      [
        'Singer: Keterampilan apa yang meningkat (merawat, mengolah, memasarkan)?',
        state.cycleReflection.singer,
      ],
      [
        'Nilai Islam: Apa makna tugas manusia sebagai khalifah di bumi setelah kegiatan ini?',
        state.cycleReflection.nilaiIslam,
      ],
      ['Perbaikan untuk siklus berikutnya', state.cycleReflection.perbaikanBerikutnya],
    ],
    headStyles: {fillColor: primaryGreen, textColor: [255, 255, 255], fontSize: 9},
    styles: {fontSize: 8.3, cellPadding: 2.6, lineColor: [165, 185, 160], textColor: [15, 23, 42]},
    columnStyles: {0: {cellWidth: 95, fontStyle: 'bold'}},
  });

  let endReflY = (doc as unknown as {lastAutoTable: {finalY: number}}).lastAutoTable.finalY + 10;
  if (endReflY + 24 > 195) {
    addJournalFooter(doc, pageCounter);
    pageCounter += 1;
    doc.addPage('a4', 'landscape');
    endReflY = 30;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Koordinator Kebun Ekskul,', 40, endReflY);
  doc.text(`Ciamis, ${new Date().toLocaleDateString('id-ID')}`, 205, endReflY - 5);
  doc.text('Pembina IRMA Nurul Ihsan,', 205, endReflY);

  doc.setFont('helvetica', 'bold');
  doc.text('Rifqii Nadhir Fairuz Nurfajar', 40, endReflY + 20);
  doc.text('Dede Suherman, S.Kom.', 205, endReflY + 20);

  addJournalFooter(doc, pageCounter);

  doc.save(`Jurnal-Harian-Kebun-IRMA-Resmi-${new Date().toISOString().slice(0, 10)}.pdf`);
}
