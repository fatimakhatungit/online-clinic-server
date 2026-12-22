
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

// Get all users
router.get(
  "/users",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const db = getDB();

      const users = await db.collection("users")
        .find({}, {
          projection: { password: 0 }
        })
        .toArray();

      res.send({
        success: true,
        users,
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
