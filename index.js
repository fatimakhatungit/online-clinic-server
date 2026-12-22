
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
require("dotenv").config();

const verifyToken = require("./src/middlewares/verifyToken");
const verifyRole = require("./src/middlewares/verifyRole");
const adminRoutes = require("./src/routes/admin.routes");
const { connectDB } = require("./src/config/db");
const authRoutes = require("./src/routes/auth.routes");
const doctorRoutes = require("./src/routes/doctor.routes");
const appointmentRoutes = require("./src/routes/appointment.routes");
const paymentRoutes = require("./src/routes/payment.routes");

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

// Admin Routes
app.use("/admin", adminRoutes);
app.use("/auth", authRoutes); 
app.use("/doctors", doctorRoutes);
app.use("/appointments", appointmentRoutes);
app.use("/payments", paymentRoutes);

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

// Private route
app.get("/private", verifyToken, (req, res) => {
  res.send({
    success: true,
    message: "Private API accessed successfully",
    user: req.user,
  });
});

// Admin test route
app.get(
  "/admin",
  verifyToken,
  verifyRole("admin"),
  (req, res) => {
    res.send({
      success: true,
      message: "Welcome Admin!",
    });
  }
);

// Start server
const startServer = async () => {
  await connectDB();

  app.listen(port, () => {
    console.log(`Online Clinic Server running on port ${port}`);
  });
};

startServer();
