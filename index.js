const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
require("dotenv").config();

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
  })
);

app.use(express.json());
app.use(cookieParser());

// Root route
app.get("/", (req, res) => {
  res.send("Online Clinic Server is Running!");
});

// Health check
app.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Online Clinic Server is healthy",
  });
});

// Start server
const { connectDB } = require("./src/config/db");

const startServer = async () => {
  await connectDB();

  app.listen(port, () => {
    console.log(`Online Clinic Server running on port ${port}`);
  });
};

startServer();