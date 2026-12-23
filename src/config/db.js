import mongoose from 'mongoose';

mongoose.set('strictQuery', true);

mongoose.connection.on('error', (error) => console.error(`MongoDB error: ${error.message}`));
mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected'));

export const connectDB = async (uri) => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  console.log(`MongoDB connected: ${mongoose.connection.host}`);
};

export const disconnectDB = () => mongoose.disconnect();
