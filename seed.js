require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const User = require('./models/User');

async function seed() {
  await connectDB();

  const users = [
    {
      name: 'Dr. Kavitha Rao',
      email: 'dr.kavitha@example.test',
      role: 'doctor',
      preferredLanguage: 'en-IN',
    },
    {
      name: 'Dr. Rohan Kulkarni',
      email: 'dr.rohan@example.test',
      role: 'doctor',
      preferredLanguage: 'hi-IN',
    },
    {
      name: 'Asha Nair (Synthetic)',
      email: 'asha.patient@example.test',
      role: 'patient',
      preferredLanguage: 'ml-IN',
      syntheticRecord: {
        history: 'Mild hypertension for 2 years; routine follow-up.',
        medications: 'Amlodipine 5mg once daily',
        allergies: 'No known drug allergies',
      },
    },
    {
      name: 'Vikram Verma (Synthetic)',
      email: 'vikram.patient@example.test',
      role: 'patient',
      preferredLanguage: 'hi-IN',
      syntheticRecord: {
        history: 'Work-related sleep trouble and stress check-in.',
        medications: 'None',
        allergies: 'Penicillin (rash)',
      },
    },
  ];

  for (const u of users) {
    await User.updateOne({ email: u.email }, { $set: u }, { upsert: true });
  }

  console.log('Seeded 2 synthetic doctors and 2 synthetic patients');
  await mongoose.connection.close();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});