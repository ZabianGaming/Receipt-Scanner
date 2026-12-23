import './styles.css';
import type { PurchaseDate } from '@receipts/domain';
import { PREPROCESS_VARIANTS, type PreprocessVariant } from '@receipts/image-processing';
import { OcrEngineRegistry } from '@receipts/ocr-core';
import { parseLabels, type FixtureLabel } from '@receipts/ocr-eval';
import { TESSERACT_JS_VERSION, tesseractFactory } from '@receipts/ocr-tesseract';
import { LAB_CATALOG } from './catalog.ts';
import { runPipeline } from './pipeline.ts';
import { archiveSummary, reportsByVariant, resolutionSummary, type LabRunRecord } from './report.ts';
import { archiveSummaryLine, resolutionSummaryLine, resultRow, summaryTable } from './ui.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const imagesInput = $<HTMLInputElement>('images');
const labelsInput = $<HTMLInputElement>('labels');
const variantSelect = $<HTMLSelectElement>('variant');
const archiveInput = $<HTMLInputElement>('archive');
const runButton = $<HTMLButtonElement>('run');
const cancelButton = $<HTMLButtonElement>('cancel');
const exportButton = $<HTMLButtonElement>('export');
const status = $<HTMLElement>('status');
const summary = $<HTMLElement>('summary');
const tbody = $<HTMLTableSectionElement>('results');

const registry = new OcrEngineRegistry();
registry.register(tesseractFactory);
const engine = registry.create('tesseract');
let engineReady = false;
const assetBaseUrl = `${import.meta.env.BASE_URL}ocr/tesseract/${TESSERACT_JS_VERSION}`;

let records: LabRunRecord[] = [];
let labels: FixtureLabel[] = [];
let controller: AbortController | null = null;
let archiveUrls: string[] = [];

function today(): PurchaseDate {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

async function ensureEngine(): Promise<number> {
  if (engineReady) return 0;
  const t0 = performance.now();
  await engine.initialize({ languages: ['eng'], assetBaseUrl });
  engineReady = true;
  return performance.now() - t0;
}

async function readLabels(): Promise<FixtureLabel[]> {
  const file = labelsInput.files?.[0];
  if (!file) return [];
  return parseLabels(JSON.parse(await file.text()));
}

function renderSummary(): void {
  const lines = [archiveSummaryLine(archiveSummary(records)), resolutionSummaryLine(resolutionSummary(records))];
  summary.replaceChildren(
    summaryTable(reportsByVariant(records, labels, LAB_CATALOG.merchants)),
    ...lines.filter((l): l is HTMLElement => l !== null),
  );
}

function setRunning(running: boolean): void {
  runButton.disabled = running;
  cancelButton.disabled = !running;
  exportButton.disabled = running || records.length === 0;
}

async function run(): Promise<void> {
  const files = [...(imagesInput.files ?? [])];
  if (files.length === 0) {
    status.textContent = 'Choose one or more receipt images first.';
    return;
  }
  try {
    labels = await readLabels();
  } catch (e) {
    status.textContent = `labels.json is invalid: ${e instanceof Error ? e.message : String(e)}`;
    return;
  }
  const choice = variantSelect.value as PreprocessVariant | 'all';
  const variants: PreprocessVariant[] = choice === 'all' ? PREPROCESS_VARIANTS : [choice];
  const byFile = new Map(labels.map((l) => [l.file, l]));
  records = [];
  for (const url of archiveUrls) URL.revokeObjectURL(url);
  archiveUrls = [];
  tbody.replaceChildren();
  renderSummary();
  controller = new AbortController();
  setRunning(true);
  const total = files.length * variants.length;
  let done = 0;
  outer: for (const variant of variants) {
    for (const file of files) {
      if (controller.signal.aborted) break outer;
      const prefix = `${done + 1}/${total} ${file.name} (${variant})`;
      let archiveUrl: string | undefined;
      const record = await runPipeline(file, {
        archive: archiveInput.checked,
        onArchive: (blob) => {
          archiveUrl = URL.createObjectURL(blob);
          archiveUrls.push(archiveUrl);
        },
        engine,
        variant,
        catalog: LAB_CATALOG,
        scanDate: today(),
        signal: controller.signal,
        ensureEngine,
        onStage: (s) => (status.textContent = `${prefix}: ${s}…`),
      });
      if (record.error?.stage === 'ocr') engineReady = false;
      records.push(record);
      const row = resultRow(record, byFile.get(record.file), archiveUrl);
      tbody.append(row, row.detailRow);
      done += 1;
      renderSummary();
    }
  }
  status.textContent = controller.signal.aborted ? `Cancelled after ${done} of ${total}.` : `Finished ${done} runs.`;
  controller = null;
  setRunning(false);
}

function exportResults(): void {
  const memory = (performance as unknown as { memory?: Record<string, number> }).memory;
  const payload = {
    generatedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    engine: { id: engine.id, version: engine.version },
    memory: memory ? { usedJSHeapSize: memory.usedJSHeapSize, jsHeapSizeLimit: memory.jsHeapSizeLimit } : null,
    labelsProvided: labels.length,
    reports: reportsByVariant(records, labels, LAB_CATALOG.merchants),
    archive: archiveSummary(records),
    resolution: resolutionSummary(records),
    runs: records.map(({ ocr: _ocr, recognition, ...rest }) => ({
      ...rest,
      merchantStatus: recognition?.merchant.status ?? null,
      merchantEvidence: recognition?.merchant.evidence ?? [],
      parseWarnings: recognition?.parse.warnings ?? [],
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ocr-lab-results-${payload.generatedAt.replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

runButton.addEventListener('click', () => void run());
cancelButton.addEventListener('click', () => controller?.abort());
exportButton.addEventListener('click', exportResults);
setRunning(false);
renderSummary();
