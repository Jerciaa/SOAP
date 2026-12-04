const mongoose = require('mongoose');

const noteSchema = new mongoose.Schema(
  {
    visitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Visit', required: true, unique: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    visitType: { type: String, required: true },
    soapDraft: {
      subjective: { type: String, default: '' },
      objective: { type: String, default: '' },
      assessment: { type: String, default: '' },
      plan: { type: String, default: '' },
    },
    finalNote: {
      subjective: { type: String, default: '' },
      objective: { type: String, default: '' },
      assessment: { type: String, default: '' },
      plan: { type: String, default: '' },
    },
    status: {
      type: String,
      enum: ['draft', 'approved', 'rejected'],
      default: 'draft',
    },
    editedByDoctor: { type: Boolean, default: false },
    rejectionReason: { type: String, default: '' },
    patientSummary: {
      statusText: { type: String, default: '' },
      spokenSummary: { type: String, default: '' },
      sentAt: { type: Date, default: null },
    },
    latencyMs: { type: Number, default: 0 },
    estimatedCostInr: { type: Number, default: 0 },
    approvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Note', noteSchema);