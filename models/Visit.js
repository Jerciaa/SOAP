const mongoose = require('mongoose');

const subtitleTurnSchema = new mongoose.Schema(
  {
    speakerRole: { type: String, enum: ['doctor', 'patient'], required: true },
    detectedLanguage: { type: String, default: 'unknown' },
    originalText: { type: String, required: true },
    subtitleText: { type: String, required: true },
    subtitleLanguage: { type: String, required: true },
    analysisActiveWhenSpoken: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const visitSchema = new mongoose.Schema(
  {
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    visitType: {
      type: String,
      enum: ['primary_care_followup', 'mental_health_checkin'],
      required: true,
    },
    callStatus: {
      type: String,
      enum: ['ringing', 'declined', 'active', 'ended'],
      default: 'ringing',
    },
    consentStatus: {
      type: String,
      enum: ['pending', 'granted', 'revoked'],
      default: 'pending',
    },
    noteAnalysisActive: { type: Boolean, default: false },
    consentEvents: [
      {
        action: { type: String, enum: ['granted', 'revoked', 'reconsented'], required: true },
        byRole: { type: String, enum: ['doctor', 'patient'], required: true },
        at: { type: Date, default: Date.now },
      },
    ],
    subtitles: [subtitleTurnSchema],
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Visit', visitSchema);