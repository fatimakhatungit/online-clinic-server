const stripe = require("../config/stripe");
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

// Book an appointment (Patient only)
router.post(
  "/",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const { doctorId, appointmentDate, appointmentTime } = req.body;

      if (!doctorId || !appointmentDate || !appointmentTime) {
        return res.status(400).send({
          success: false,
          message: "Doctor, date and time are required",
        });
      }

      if (!ObjectId.isValid(doctorId)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Doctor ID",
        });
      }

     const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const selectedDate = new Date(`${appointmentDate}T00:00:00Z`);

const todayInDhaka = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

if (
  !datePattern.test(appointmentDate) ||
  Number.isNaN(selectedDate.getTime()) ||
  selectedDate.toISOString().slice(0, 10) !== appointmentDate ||
  appointmentDate <= todayInDhaka
) {
        return res.status(400).send({
          success: false,
          message: "Please select a valid future date",
        });
      }

      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(appointmentTime)) {
        return res.status(400).send({
          success: false,
          message: "Invalid appointment time",
        });
      }

      const db = getDB();

      const doctor = await db.collection("doctors").findOne({
        _id: new ObjectId(doctorId),
        status: "active",
      });

      if (!doctor) {
        return res.status(404).send({
          success: false,
          message: "Doctor not found or inactive",
        });
      }

      const appointment = {
        patientEmail: req.user.email,
        doctorId: doctor._id,
        doctorName: doctor.name,
        appointmentDate,
        appointmentTime,
        fee: doctor.fee,
        status: "pending",
        paymentStatus: "unpaid",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Prevent double booking
      const result = await db.collection("appointments").updateOne(
        {
          doctorId: doctor._id,
          appointmentDate,
          appointmentTime,
        },
        {
          $setOnInsert: appointment,
        },
        { upsert: true }
      );

      if (result.upsertedCount === 0) {
        return res.status(409).send({
          success: false,
          message: "This appointment slot is already booked",
        });
      }

      res.status(201).send({
        success: true,
        message: "Appointment booked successfully",
        appointmentId: result.upsertedId,
      });
    } catch (error) {
      next(error);
    }
  }
);


// Get appointments for logged-in doctor
// Doctor: Get Own Appointments with Search, Filter and Pagination
router.get(
  "/doctor-appointments",
  verifyToken,
  verifyRole("doctor"),
  async (req, res, next) => {
    try {
      const db = getDB();

      const doctor = await db.collection("doctors").findOne({
        email: req.user.email,
        status: "active",
      });

      if (!doctor) {
        return res.status(404).send({
          success: false,
          message: "Doctor profile not found",
        });
      }

      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(
        50,
        Math.max(1, parseInt(req.query.limit) || 10)
      );

      const skip = (page - 1) * limit;

      const query = {
        doctorId: doctor._id,
      };

      // Filter by appointment status
      if (req.query.status) {
        const allowedStatuses = [
          "pending",
          "confirmed",
          "cancelled",
          "completed",
        ];

        if (!allowedStatuses.includes(req.query.status)) {
          return res.status(400).send({
            success: false,
            message: "Invalid appointment status",
          });
        }

        query.status = req.query.status;
      }

      // Filter by appointment date
      if (req.query.date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
          return res.status(400).send({
            success: false,
            message: "Invalid date format. Use YYYY-MM-DD",
          });
        }

        query.appointmentDate = req.query.date;
      }

      // Search by patient email
      if (req.query.search) {
        query.patientEmail = {
          $regex: req.query.search.trim(),
          $options: "i",
        };
      }

      const [appointments, totalAppointments] = await Promise.all([
        db.collection("appointments")
          .find(query)
          .project({ paymentIntentId: 0 })
          .sort({ appointmentDate: 1, appointmentTime: 1 })
          .skip(skip)
          .limit(limit)
          .toArray(),

        db.collection("appointments").countDocuments(query),
      ]);

      res.send({
        success: true,
        appointments,
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(totalAppointments / limit),
          totalAppointments,
          limit,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// Update appointment status (Doctor only)
router.patch(
  "/:id/status",
  verifyToken,
  verifyRole("doctor"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Appointment ID",
        });
      }

      if (!["confirmed", "cancelled", "completed"].includes(status)) {
        return res.status(400).send({
          success: false,
          message: "Invalid appointment status",
        });
      }

      // Determine the expected current status
      const currentStatus =
        status === "completed" ? "confirmed" : "pending";

      const db = getDB();

      const doctor = await db.collection("doctors").findOne({
        email: req.user.email,
        status: "active",
      });

      if (!doctor) {
        return res.status(404).send({
          success: false,
          message: "Doctor profile not found",
        });
      }

      // Doctor can update only their own appointments
      const result = await db.collection("appointments").updateOne(
        {
          _id: new ObjectId(id),
          doctorId: doctor._id,
          status: currentStatus,
          ...(["confirmed", "completed"].includes(status)
            ? { paymentStatus: "paid" }
            : {}),
        },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "Appointment not found or cannot be updated",
        });
      }

      res.send({
        success: true,
        message: "Appointment status updated successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// Get logged-in patient's appointments

router.get(
  "/my-appointments",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const db = getDB();

      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(
        50,
        Math.max(1, parseInt(req.query.limit) || 10)
      );

      const skip = (page - 1) * limit;

      const query = {
        patientEmail: req.user.email,
      };

      const [appointments, totalAppointments] = await Promise.all([
        db.collection("appointments")
          .find(query)
          .project({ paymentIntentId: 0 })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray(),

        db.collection("appointments").countDocuments(query),
      ]);

      res.send({
        success: true,
        appointments,
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(totalAppointments / limit),
          totalAppointments,
          limit,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);


// Cancel own appointment (Patient only)
router.patch(
  "/:id/cancel",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Appointment ID",
        });
      }

      const db = getDB();

      // Only confirmed appointments can be completed
if (status === "completed") {
  const appointment = await db.collection("appointments").findOne({
    _id: new ObjectId(id),
    doctorId: doctor._id,
    status: "confirmed",
    paymentStatus: "paid",
  });

  if (!appointment) {
    return res.status(400).send({
      success: false,
      message: "Only confirmed and paid appointments can be completed",
    });
  }
}

      const result = await db.collection("appointments").updateOne(
        {
          _id: new ObjectId(id),
          patientEmail: req.user.email,
          status: "pending",
          paymentStatus: "unpaid",
        },
        {
          $set: {
            status: "cancelled",
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "Appointment not found or cannot be cancelled",
        });
      }

      res.send({
        success: true,
        message: "Appointment cancelled successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// Create Stripe Payment Intent
router.post(
  "/:id/create-payment-intent",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Appointment ID",
        });
      }

      const db = getDB();

      const appointment = await db.collection("appointments").findOne({
        _id: new ObjectId(id),
        patientEmail: req.user.email,
        status: "pending",
        paymentStatus: "unpaid",
      });

      if (!appointment) {
        return res.status(404).send({
          success: false,
          message: "Appointment not found or payment is not available",
        });
      }

      // Reuse existing Payment Intent
      if (appointment.paymentIntentId) {
        const existingIntent = await stripe.paymentIntents.retrieve(
          appointment.paymentIntentId
        );

        if (
          ["requires_payment_method", "requires_confirmation", "requires_action"]
            .includes(existingIntent.status)
        ) {
          return res.send({
            success: true,
            clientSecret: existingIntent.client_secret,
          });
        }
      }

      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(appointment.fee * 100),
        currency: "bdt",
        metadata: {
          appointmentId: appointment._id.toString(),
          patientEmail: req.user.email,
        },
      });

      await db.collection("appointments").updateOne(
        {
          _id: new ObjectId(id),
          patientEmail: req.user.email,
          status: "pending",
          paymentStatus: "unpaid",
        },
        {
          $set: {
            paymentIntentId: paymentIntent.id,
            updatedAt: new Date(),
          },
        }
      );

      res.send({
        success: true,
        clientSecret: paymentIntent.client_secret,
      });
    } catch (error) {
      next(error);
    }
  }
);
// Verify Stripe Payment
router.post(
  "/:id/verify-payment",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { paymentIntentId } = req.body;

      if (!ObjectId.isValid(id) || !paymentIntentId) {
        return res.status(400).send({
          success: false,
          message: "Invalid appointment or payment information",
        });
      }

      const db = getDB();

      const appointment = await db.collection("appointments").findOne({
        _id: new ObjectId(id),
        patientEmail: req.user.email,
      });

      if (!appointment) {
        return res.status(404).send({
          success: false,
          message: "Appointment not found",
        });
      }

      if (appointment.paymentStatus === "paid") {
        return res.status(409).send({
          success: false,
          message: "Appointment is already paid",
        });
      }

      if (appointment.paymentIntentId !== paymentIntentId) {
  return res.status(400).send({
    success: false,
    message: "Payment Intent does not match this appointment",
  });
}

      const paymentIntent = await stripe.paymentIntents.retrieve(
        paymentIntentId
      );

      if (
        paymentIntent.status !== "succeeded" ||
        paymentIntent.metadata.appointmentId !== id ||
        paymentIntent.metadata.patientEmail !== req.user.email ||
        paymentIntent.currency !== "bdt" ||
        paymentIntent.amount !== Math.round(appointment.fee * 100)
      ) {
        return res.status(400).send({
          success: false,
          message: "Payment verification failed",
        });
      }

      const result = await db.collection("appointments").updateOne(
        {
          _id: new ObjectId(id),
          patientEmail: req.user.email,
          status: "pending",
          paymentStatus: "unpaid",
        },
        {
          $set: {
            paymentStatus: "paid",
            updatedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount === 0) {
        return res.status(409).send({
          success: false,
          message: "Appointment payment could not be updated",
        });
      }

      res.send({
        success: true,
        message: "Payment verified successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// Admin: Get All Appointments
router.get(
  "/admin/all",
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

      const [appointments, totalAppointments] = await Promise.all([
        db.collection("appointments")
          .find(query)
          .project({ paymentIntentId: 0 })
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray(),

        db.collection("appointments").countDocuments(query),
      ]);

      res.send({
        success: true,
        appointments,
        pagination: {
          currentPage: page,
          totalPages: Math.ceil(totalAppointments / limit),
          totalAppointments,
          limit,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
