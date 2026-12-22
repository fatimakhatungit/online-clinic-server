
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

// Get all active doctors
router.get("/", async (req, res, next) => {
  try {
    const db = getDB();

    const doctors = await db.collection("doctors")
      .find({ status: "active" })
      .toArray();

    res.send({
      success: true,
      doctors,
    });
  } catch (error) {
    next(error);
  }
});

// Get single doctor
router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        success: false,
        message: "Invalid Doctor ID",
      });
    }

    const db = getDB();

    const doctor = await db.collection("doctors").findOne({
      _id: new ObjectId(id),
      status: "active",
    });

    if (!doctor) {
      return res.status(404).send({
        success: false,
        message: "Doctor not found",
      });
    }

    res.send({
      success: true,
      doctor,
    });
  } catch (error) {
    next(error);
  }
});

// Create doctor profile (Admin only)
router.post(
  "/",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const { name, email, specialization, qualification, experience, fee } = req.body;

      if (!name || !email || !specialization || !qualification) {
        return res.status(400).send({
          success: false,
          message: "Required fields are missing",
        });
      }

      const db = getDB();

      const doctor = {
        name,
        email: email.toLowerCase(),
        specialization,
        qualification,
        experience: Number(experience) || 0,
        fee: Number(fee) || 0,
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("doctors").insertOne(doctor);

      res.status(201).send({
        success: true,
        message: "Doctor created successfully",
        doctorId: result.insertedId,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Update doctor profile (Admin only)
router.patch(
  "/:id",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Doctor ID",
        });
      }

      const allowedFields = [
        "name",
        "specialization",
        "qualification",
        "experience",
        "fee",
        "status",
      ];

      const updateData = {};

      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updateData[field] = req.body[field];
        }
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).send({
          success: false,
          message: "No valid fields to update",
        });
      }

      if (updateData.status && !["active", "inactive"].includes(updateData.status)) {
        return res.status(400).send({
          success: false,
          message: "Invalid doctor status",
        });
      }

      const db = getDB();

      const result = await db.collection("doctors").updateOne(
        { _id: new ObjectId(id) },
        { $set: { ...updateData, updatedAt: new Date() } }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "Doctor not found",
        });
      }

      res.send({
        success: true,
        message: "Doctor updated successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// Delete doctor (Admin only)
router.delete(
  "/:id",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Doctor ID",
        });
      }

      const db = getDB();

      const result = await db.collection("doctors").deleteOne({
        _id: new ObjectId(id),
      });

      if (result.deletedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "Doctor not found",
        });
      }

      res.send({
        success: true,
        message: "Doctor deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
