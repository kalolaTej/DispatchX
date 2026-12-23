import mongoose from "mongoose";
import { DB_NAME } from "../constant.js";

const connectDB = async () => {
    try {
        const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017";
        const connectionInstance = await mongoose.connect(uri, {
            dbName: DB_NAME
        });
        console.log(`\nMongoDB connected... DB HOST: ${connectionInstance.connection.host}`);
        console.log(`MongoDB connected... DB NAME: ${connectionInstance.connection.name}\n`);
        return connectionInstance;
    } catch (error) {
        console.error("MONGODB connection error:", error);
        process.exit(1);
    }
};

export default connectDB;
