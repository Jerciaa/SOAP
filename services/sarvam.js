const axios = require('axios');
const FormData = require('form-data');

const SARVAM_BASE_URL = 'https://api.sarvam.ai';

function getHeaders(extra = {}) {
  return {
    'api-subscription-key': process.env.SARVAM_API_KEY,
    ...extra,
  };
}

async function transcribeAudio({ audioBuffer, mimeType, filename, languageCode }) {
  const start = Date.now();

  if (!process.env.SARVAM_API_KEY) {
    return {
      transcript: '[Mock STT: multi-language / code-mixed turn]',
      detectedLanguage: languageCode || 'unknown',
      latencyMs: Date.now() - start,
      costInr: 0,
    };
  }

  const form = new FormData();
  form.append('file', audioBuffer, {
    filename: filename || 'turn.webm',
    contentType: mimeType || 'audio/webm',
  });
  form.append('model', 'saaras:v4');
  form.append('mode', 'codemix');
  form.append('language_code', languageCode || 'unknown');

  const res = await axios.post(`${SARVAM_BASE_URL}/speech-to-text`, form, {
    headers: getHeaders(form.getHeaders()),
  });

  const latencyMs = Date.now() - start;
  const costInr = 0.02;

  return {
    transcript: res.data.transcript || '',
    detectedLanguage: res.data.language_code || languageCode || 'unknown',
    latencyMs,
    costInr,
  };
}

async function translateText({ text, sourceLanguageCode, targetLanguageCode }) {
  const start = Date.now();

  if (!text || !text.trim()) {
    return { translatedText: '', latencyMs: 0, costInr: 0 };
  }

  if (!process.env.SARVAM_API_KEY) {
    return {
      translatedText: `[${targetLanguageCode}] ${text}`,
      latencyMs: Date.now() - start,
      costInr: 0,
    };
  }

  if (sourceLanguageCode && sourceLanguageCode === targetLanguageCode) {
    return {
      translatedText: text,
      latencyMs: Date.now() - start,
      costInr: 0,
    };
  }

  const res = await axios.post(
    `${SARVAM_BASE_URL}/translate`,
    {
      input: text,
      source_language_code: sourceLanguageCode && sourceLanguageCode !== 'unknown' ? sourceLanguageCode : 'auto',
      target_language_code: targetLanguageCode,
      model: 'mayura:v1',
      mode: 'formal',
    },
    { headers: getHeaders({ 'Content-Type': 'application/json' }) }
  );

  return {
    translatedText: res.data.translated_text || text,
    latencyMs: Date.now() - start,
    costInr: 0.01,
  };
}

async function generateSoapDraft({ visitType, conversationHistory, existingDraft }) {
  const start = Date.now();

  if (!process.env.SARVAM_API_KEY) {
    const joined = conversationHistory
      .map((t) => `${t.speakerRole.toUpperCase()} (${t.spokenLanguage}): ${t.originalText}`)
      .join(' | ');
    return {
      soapDraft: {
        subjective: joined || existingDraft?.subjective || '',
        objective: existingDraft?.objective || 'Teleconsultation audio/text turn recorded.',
        assessment: existingDraft?.assessment || `Initial ${visitType} review from multilingual turn.`,
        plan: existingDraft?.plan || 'Clarify symptoms, follow up, and confirm care plan.',
      },
      latencyMs: Date.now() - start,
      costInr: 0,
    };
  }

  const transcriptBlock = conversationHistory
    .map(
      (t, idx) =>
        `${idx + 1}. [${t.speakerRole} | lang=${t.spokenLanguage}]: ${t.originalText}${
          t.englishText ? ` (English: ${t.englishText})` : ''
        }`
    )
    .join('\n');

  const systemPrompt = [
    'You are a clinical documentation assistant.',
    'The conversation may switch freely between English, Tanglish, Tamil + Hindi, Hinglish, Telugu + English, Malayalam + English, Kannada + English, Bengali + English, Marathi + English, Gujarati + English, Punjabi + English, Odia + English, or any other code-mixed Indian language combinations.',
    'Understand all languages and code-switched segments accurately and output ONLY valid JSON with keys: subjective, objective, assessment, plan.',
    'All four SOAP fields must be written clearly in English.',
  ].join(' ');

  const userPrompt = [
    `Visit type: ${visitType}`,
    existingDraft ? `Current draft JSON: ${JSON.stringify(existingDraft)}` : 'No prior draft.',
    'Conversation turns:',
    transcriptBlock,
  ].join('\n\n');

  const res = await axios.post(
    `${SARVAM_BASE_URL}/v1/chat/completions`,
    {
      model: 'sarvam-105b',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
    },
    { headers: getHeaders({ 'Content-Type': 'application/json' }) }
  );

  const rawContent = res.data?.choices?.[0]?.message?.content || '';
  const cleaned = rawContent.replace(/```json|```/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_err) {
    parsed = {
      subjective: existingDraft?.subjective || rawContent,
      objective: existingDraft?.objective || '',
      assessment: existingDraft?.assessment || '',
      plan: existingDraft?.plan || '',
    };
  }

  return {
    soapDraft: {
      subjective: parsed.subjective || '',
      objective: parsed.objective || '',
      assessment: parsed.assessment || '',
      plan: parsed.plan || '',
    },
    latencyMs: Date.now() - start,
    costInr: 0.03,
  };
}

module.exports = {
  transcribeAudio,
  translateText,
  generateSoapDraft,
};