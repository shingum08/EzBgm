/* 악보 PDF 모듈(v1.22): MusicXML → OpenSheetMusicDisplay(canvas) → jsPDF(A4). 'PDF 악보' 누를 때만 불러온다.
   글자(제목·코드 이름)는 브라우저가 그린 그림으로 들어가 한글·♭가 깨지지 않는다 */
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import { jsPDF } from 'jspdf';

async function scorePdf(xml, opt = {}) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;background:#fff';
  document.body.append(host);
  try {
    const osmd = new OpenSheetMusicDisplay(host, { backend: 'canvas', autoResize: false, drawTitle: true, drawComposer: false, drawPartNames: false, pageFormat: 'A4_P', pageBackgroundColor: '#FFFFFF', drawingParameters: 'default' });
    osmd.setLogLevel('error');
    await osmd.load(xml);
    osmd.zoom = opt.zoom || 1;
    osmd.render();
    const canvases = [...host.querySelectorAll('canvas')];
    if (!canvases.length) throw new Error('악보를 그리지 못했습니다');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    canvases.forEach((cv, i) => {
      if (i) pdf.addPage();
      const img = cv.toDataURL('image/jpeg', 0.92);
      const w = 210, h = Math.min(297, w * cv.height / cv.width);
      pdf.addImage(img, 'JPEG', 0, 0, w, h);
    });
    return { blob: pdf.output('blob'), pages: canvases.length };
  } finally { host.remove(); }
}
window.SongSketchScore = { scorePdf };
