import fs from 'fs';
import path from 'path';

interface ExportedModel {
  model_type: string;
  dataset_name: string;
  trained_at: string;
  preprocessing: {
    lowercase: boolean;
    strip_html: boolean;
    token_pattern: string;
    ngram_range: [number, number];
    sublinear_tf: boolean;
    norm: string;
  };
  dataset_stats: {
    total_emails: number;
    safe_emails: number;
    phishing_emails: number;
    train_size: number;
    test_size: number;
  };
  metrics: {
    accuracy: number;
    precision: number;
    recall: number;
    f1_score: number;
    confusion_matrix: number[][];
  };
  calibration: {
    method: string;
    slope: number;
    intercept: number;
    threshold_validation_f1: number;
  };
  phishing_threshold: number;
  vocabulary: Record<string, number>;
  idf: number[];
  coefficients: number[];
  intercept: number;
  sample_checks?: Array<{
    text_snippet: string;
    sklearn_phishing_prob: number;
  }>;
}

export interface MlPredictionResult {
  model_ready: boolean;
  prediction: 'PHISHING' | 'LEGITIMATE' | 'UNAVAILABLE';
  confidence: number | null;
  phishing_probability: number | null;
  explanation: string;
  top_signals: Array<{ term: string; weight: number; direction: 'phishing' | 'legitimate' }>;
  decision_threshold: number | null;
  dataset_name?: string;
  metrics?: ExportedModel['metrics'];
}

const MODEL_PATH = path.resolve(process.cwd(), 'ml', 'model_export.json');

let loadedModel: ExportedModel | null = null;
let indexToTerm: string[] = [];
let modelLoadError = '';

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
  };
  return input
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, (m) => named[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Matches clean_email_text() in ml/train_email_model.py identically.
 */
export function cleanEmailTextForMl(rawText: string): string {
  if (!rawText) return '';
  let text = decodeHtmlEntities(rawText);
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.toLowerCase();
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function loadModelFromDisk(): void {
  try {
    if (!fs.existsSync(MODEL_PATH)) {
      modelLoadError = 'Trained email ML model file (ml/model_export.json) not found. Run ml/train_email_model.py first.';
      loadedModel = null;
      return;
    }
    const raw = fs.readFileSync(MODEL_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as ExportedModel;
    if (
      !parsed.vocabulary ||
      !parsed.idf ||
      !parsed.coefficients ||
      !parsed.calibration ||
      !Number.isFinite(parsed.phishing_threshold)
    ) {
      modelLoadError = 'Invalid model_export.json format.';
      loadedModel = null;
      return;
    }
    loadedModel = parsed;
    indexToTerm = new Array(parsed.idf.length);
    for (const [term, idx] of Object.entries(parsed.vocabulary)) {
      indexToTerm[idx] = term;
    }
    modelLoadError = '';
  } catch (err) {
    modelLoadError = err instanceof Error ? err.message : 'Failed to load ML model.';
    loadedModel = null;
  }
}

loadModelFromDisk();

export function getMlModelInfo() {
  if (!loadedModel) {
    return {
      model_ready: false,
      error: modelLoadError || 'ML model is not yet trained.',
    };
  }
  return {
    model_ready: true,
    model_type: loadedModel.model_type,
    dataset_name: loadedModel.dataset_name,
    trained_at: loadedModel.trained_at,
    vocabulary_size: Object.keys(loadedModel.vocabulary).length,
    dataset_stats: loadedModel.dataset_stats,
    metrics: loadedModel.metrics,
    preprocessing: loadedModel.preprocessing,
    calibration: loadedModel.calibration,
    phishing_threshold: loadedModel.phishing_threshold,
  };
}

export function predictEmailWithMl(subject: string, body: string): MlPredictionResult {
  if (!loadedModel) {
    return {
      model_ready: false,
      prediction: 'UNAVAILABLE',
      confidence: null,
      phishing_probability: null,
      explanation:
        modelLoadError ||
        'Machine learning model is not yet trained. Classification relies on sender, URL, and order verification checks.',
      top_signals: [],
      decision_threshold: null,
    };
  }

  const combined = cleanEmailTextForMl(`${subject || ''} ${body || ''}`);
  const toCalibratedProbability = (rawLogit: number) => {
    const calibratedLogit =
      loadedModel!.calibration.slope * rawLogit + loadedModel!.calibration.intercept;
    if (calibratedLogit >= 0) {
      return 1 / (1 + Math.exp(-calibratedLogit));
    }
    const expLogit = Math.exp(calibratedLogit);
    return expLogit / (1 + expLogit);
  };
  if (!combined) {
    const probability = toCalibratedProbability(loadedModel.intercept);
    return {
      model_ready: true,
      prediction: probability >= loadedModel.phishing_threshold ? 'PHISHING' : 'LEGITIMATE',
      confidence: Number(
        (probability >= loadedModel.phishing_threshold ? probability : 1 - probability).toFixed(4)
      ),
      phishing_probability: Number(probability.toFixed(4)),
      explanation: 'Insufficient email text content for TF-IDF feature extraction.',
      top_signals: [],
      decision_threshold: loadedModel.phishing_threshold,
      dataset_name: loadedModel.dataset_name,
      metrics: loadedModel.metrics,
    };
  }

  // Exact match to TfidfVectorizer(token_pattern=r"(?u)\b[a-zA-Z0-9_]{2,}\b", ngram_range=(1, 2))
  const unigrams = combined.match(/\b[a-z0-9_]{2,}\b/g) || [];
  const termCounts = new Map<number, number>();

  for (let i = 0; i < unigrams.length; i++) {
    const uIdx = loadedModel.vocabulary[unigrams[i]];
    if (uIdx !== undefined) {
      termCounts.set(uIdx, (termCounts.get(uIdx) || 0) + 1);
    }
    if (i + 1 < unigrams.length) {
      const bigram = `${unigrams[i]} ${unigrams[i + 1]}`;
      const bIdx = loadedModel.vocabulary[bigram];
      if (bIdx !== undefined) {
        termCounts.set(bIdx, (termCounts.get(bIdx) || 0) + 1);
      }
    }
  }

  if (termCounts.size === 0) {
    const prob = toCalibratedProbability(loadedModel.intercept);
    return {
      model_ready: true,
      prediction: prob >= loadedModel.phishing_threshold ? 'PHISHING' : 'LEGITIMATE',
      confidence: Number((prob >= loadedModel.phishing_threshold ? prob : 1 - prob).toFixed(4)),
      phishing_probability: Number(prob.toFixed(4)),
      explanation: 'No vocabulary terms matched; baseline Logistic Regression prior applied.',
      top_signals: [],
      decision_threshold: loadedModel.phishing_threshold,
      dataset_name: loadedModel.dataset_name,
      metrics: loadedModel.metrics,
    };
  }

  // Compute raw TF-IDF and L2 norm
  let normSq = 0;
  const weighted = new Map<number, number>();
  for (const [idx, count] of termCounts.entries()) {
    const val = count * loadedModel.idf[idx];
    weighted.set(idx, val);
    normSq += val * val;
  }

  const l2Norm = Math.sqrt(normSq) || 1;
  let logit = loadedModel.intercept;
  const contributions: Array<{ term: string; weight: number; direction: 'phishing' | 'legitimate' }> = [];

  for (const [idx, val] of weighted.entries()) {
    const normalizedVal = val / l2Norm;
    const contrib = normalizedVal * loadedModel.coefficients[idx];
    logit += contrib;
    contributions.push({
      term: indexToTerm[idx] || `#${idx}`,
      weight: Number(contrib.toFixed(4)),
      direction: contrib >= 0 ? 'phishing' : 'legitimate',
    });
  }

  const phishingProb = toCalibratedProbability(logit);
  const isPhishing = phishingProb >= loadedModel.phishing_threshold;
  const confidence = isPhishing ? phishingProb : 1 - phishingProb;

  contributions.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const topSignals = contributions.slice(0, 6);

  const signalSummary = topSignals
    .slice(0, 3)
    .map((s) => `"${s.term}" (${s.direction})`)
    .join(', ');

  return {
    model_ready: true,
    prediction: isPhishing ? 'PHISHING' : 'LEGITIMATE',
    confidence: Number(confidence.toFixed(4)),
    phishing_probability: Number(phishingProb.toFixed(4)),
    explanation: isPhishing
      ? `Calibrated TF-IDF + Logistic Regression flagged phishing-like content (${(phishingProb * 100).toFixed(1)}% phishing probability; validation-selected threshold ${(loadedModel.phishing_threshold * 100).toFixed(1)}%). Strongest indicators: ${signalSummary || 'overall phrasing'}.`
      : `Calibrated TF-IDF + Logistic Regression did not flag phishing (${(phishingProb * 100).toFixed(1)}% probability; validation-selected threshold ${(loadedModel.phishing_threshold * 100).toFixed(1)}%). Key terms: ${signalSummary || 'neutral phrasing'}. Content analysis alone never guarantees authenticity.`,
    top_signals: topSignals,
    decision_threshold: loadedModel.phishing_threshold,
    dataset_name: loadedModel.dataset_name,
    metrics: loadedModel.metrics,
  };
}
