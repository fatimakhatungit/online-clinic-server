
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

// Get all users
// Get all users with Search, Filter and Pagination
router.get(
  "/users",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const db = getDB();

      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(
        50,
        Math.max(1, parseInt(req.query.limit) || 10)
      );

      const skip = (page - 1) * limit;

      const query = {};

      // Filter by role
      if (req.query.role) {
        const allowedRoles = ["patient", "doctor", "admin"];

        if (!allowedRoles.includes(req.query.role)) {
          return res.status(400).send({
            success: false,
            message: "Invalid user role",
          });
        }

        query.role = req.query.role;
      }

      // Filter by status
      if (req.query.status) {
        const allowedStatuses = ["active", "blocked"];

        if (!allowedStatuses.includes(req.query.status)) {
          return res.status(400).send({
            success: false,
            message: "Invalid user status",
          });
        }

        query.status = req.query.status;
      }

      // Search by name or email
      if (req.query.search) {
        const search = req.query.search.trim().replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        query.$or = [
          { name: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
        ];
      }

      const [users, totalUsers] = await Promise.all([
        db.collection("users")
          .find(query)
          .project({ password: 0 })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray(),

        db.collection("users").countDocuments(query),
      ]);

      res.send({
        success: true,
        users,
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(totalUsers / limit),
          totalUsers,
          limit,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// Admin Dashboard Statistics
router.get(
  "/dashboard-stats",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const db = getDB();

      const users = db.collection("users");
      const appointments = db.collection("appointments");

      const [
        totalUsers,
        totalPatients,
        totalDoctors,
        totalAppointments,
        pendingAppointments,
        confirmedAppointments,
        completedAppointments,
        cancelledAppointments,
        paidAppointments,
      ] = await Promise.all([
        users.countDocuments(),
        users.countDocuments({ role: "patient" }),
        users.countDocuments({ role: "doctor" }),

        appointments.countDocuments(),

        appointments.countDocuments({ status: "pending" }),
        appointments.countDocuments({ status: "confirmed" }),
        appointments.countDocuments({ status: "completed" }),
        appointments.countDocuments({ status: "cancelled" }),

        appointments.find({ paymentStatus: "paid" }).toArray(),
      ]);

      const totalRevenue = paidAppointments.reduce(
        (total, appointment) => total + Number(appointment.fee || 0),
        0
      );

      res.send({
        success: true,
        stats: {
          totalUsers,
          totalPatients,
          totalDoctors,
          totalAppointments,
          pendingAppointments,
          confirmedAppointments,
          completedAppointments,
          cancelledAppointments,
          totalPaidAppointments: paidAppointments.length,
          totalRevenue,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);
// Change User Role
router.patch(
  "/users/:id/role",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { role } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid User ID",
        });
      }

      if (!["patient", "doctor"].includes(role)) {
        return res.status(400).send({
          success: false,
          message: "Invalid role",
        });
      }

      const db = getDB();

      const result = await db.collection("users").updateOne(
        {
          _id: new ObjectId(id),
          role: { $ne: "admin" },
        },
        {
          $set: {
            role,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "User not found or cannot modify admin role",
        });
      }

      res.send({
        success: true,
        message: `User role changed to ${role} successfully`,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Block or unblock a user
router.patch(
  "/users/:id/status",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid User ID",
        });
      }

      if (!["active", "blocked"].includes(status)) {
        return res.status(400).send({
          success: false,
          message: "Status must be active or blocked",
        });
      }

      const db = getDB();

      const result = await db.collection("users").updateOne(
        { _id: new ObjectId(id), role: { $ne: "admin" } },
        { $set: { status, updatedAt: new Date() } }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "User not found or cannot modify admin account",
        });
      }

      res.send({
        success: true,
        message: `User ${status} successfully`,
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
