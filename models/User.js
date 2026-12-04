const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    role: { type: String, enum: ['doctor', 'patient'], required: true },
    preferredLanguage: { type: String, default: 'en-IN' },
    inActiveCall: { type: Boolean, default: false },
    activeCallId: { type: mongoose.Schema.Types.ObjectId, ref: 'Visit', default: null },
    syntheticRecord: {
      history: { type: String, default: '' },
      medications: { type: String, default: '' },
      allergies: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);