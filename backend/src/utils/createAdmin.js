import readline from "readline";
import dotenv from "dotenv";
dotenv.config({ path: "./.env" });

import connectDB from "../db/index.js";
import { User } from "../models/user.model.js";
import { USER_ROLES } from "../constant.js";

const ask = (rl, prompt) =>
    new Promise((resolve) => rl.question(prompt, (ans) => resolve(ans.trim())));

const run = async () => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    try {
        const fullName = process.env.ADMIN_NAME || (await ask(rl, "Admin Full Name: "));
        const username = (process.env.ADMIN_USERNAME || (await ask(rl, "Admin Username: "))).toLowerCase();
        const email = (process.env.ADMIN_EMAIL || (await ask(rl, "Admin Email: "))).toLowerCase();
        const phone = process.env.ADMIN_PHONE || (await ask(rl, "Admin Phone (optional): "));
        const password = process.env.ADMIN_PASSWORD || (await ask(rl, "Admin Password (min 8 chars): "));

        rl.close();

        if (!fullName || !username || !email || !password || password.length < 8) {
            console.error("Error: fullName, username, email, and password (min 8 chars) are required.");
            process.exit(1);
        }

        await connectDB();

        const existing = await User.findOne({ $or: [{ email }, { username }] });
        if (existing) {
            console.error(`Error: A user with email "${email}" or username "${username}" already exists.`);
            process.exit(1);
        }

        const admin = await User.create({
            fullName,
            username,
            email,
            phone,
            password,
            role: USER_ROLES.ADMIN,
            isActive: true
        });

        console.log(`\nAdmin account created successfully:`);
        console.log(`  ID:       ${admin._id}`);
        console.log(`  Email:    ${admin.email}`);
        console.log(`  Username: ${admin.username}`);
        console.log(`  Role:     ${admin.role}\n`);
        process.exit(0);
    } catch (error) {
        rl.close();
        console.error("Failed to create admin:", error.message);
        process.exit(1);
    }
};

run();
