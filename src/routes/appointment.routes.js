
const stripe = require("../config/stripe");
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

// ============================================
// Book an appointment (Patient only)
// ============================================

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

      const schedule = await db.collection("doctorSchedules").findOne({
        doctorId: doctor._id,
      });

      if (!schedule || !Array.isArray(schedule.days)) {
        return res.status(400).send({
          success: false,
          message: "Doctor has not configured an appointment schedule",
        });
      }

      const weekday = new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        timeZone: "UTC",
      }).format(selectedDate);

      const selectedDay = schedule.days.find(
        (item) => item.day === weekday
      );

      if (!selectedDay) {
        return res.status(400).send({
          success: false,
          message: "Doctor is not available on this day",
        });
      }

      const [startHour, startMinute] = selectedDay.startTime
        .split(":")
        .map(Number);

      const [endHour, endMinute] = selectedDay.endTime
        .split(":")
        .map(Number);

      const [appointmentHour, appointmentMinute] = appointmentTime
        .split(":")
        .map(Number);

      const scheduleStart = startHour * 60 + startMinute;
      const scheduleEnd = endHour * 60 + endMinute;
      const appointmentStart = appointmentHour * 60 + appointmentMinute;
      const appointmentEnd = appointmentStart + 60;

      if (
        appointmentStart < scheduleStart ||
        appointmentEnd > scheduleEnd ||
        (appointmentStart - scheduleStart) % 60 !== 0
      ) {
        return res.status(400).send({
          success: false,
          message:
            "Selected time is outside the doctor's available schedule",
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

      return res.status(201).send({
        success: true,
        message: "Appointment booked successfully",
        appointmentId: result.upsertedId,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// Doctor: Get Own Appointments
// Search, Filter and Pagination
// ============================================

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

      if (req.query.date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
          return res.status(400).send({
            success: false,
            message: "Invalid date format. Use YYYY-MM-DD",
          });
        }

        query.appointmentDate = req.query.date;
      }

      if (req.query.search) {
        const search = req.query.search.trim().replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        query.patientEmail = {
          $regex: search,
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

      return res.send({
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

// ============================================
// Doctor: Update Appointment Status
// ============================================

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

      return res.send({
        success: true,
        message: "Appointment status updated successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// Patient: Get Own Appointments
// ============================================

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

      return res.send({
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

// ============================================
// Patient: Cancel Own Appointment
// ============================================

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

      return res.send({
        success: true,
        message: "Appointment cancelled successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// Stripe: Create Payment Intent
// ============================================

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

      const amount = Math.round(Number(appointment.fee) * 100);

      if (!Number.isSafeInteger(amount) || amount <= 0) {
        return res.status(400).send({
          success: false,
          message: "Invalid appointment fee",
        });
      }

      let paymentIntent = null;

      // Check existing PaymentIntent
      if (appointment.paymentIntentId) {
        try {
          const existingIntent = await stripe.paymentIntents.retrieve(
            appointment.paymentIntentId
          );

          const validIntent =
            existingIntent.metadata.appointmentId === id &&
            existingIntent.metadata.patientEmail === req.user.email &&
            existingIntent.currency === "bdt" &&
            existingIntent.amount === amount;

          if (!validIntent) {
            return res.status(400).send({
              success: false,
              message: "Existing payment information is invalid",
            });
          }

          if (existingIntent.status === "succeeded") {
            await db.collection("appointments").updateOne(
              {
                _id: new ObjectId(id),
                patientEmail: req.user.email,
                paymentIntentId: existingIntent.id,
                paymentStatus: "unpaid",
              },
              {
                $set: {
                  paymentStatus: "paid",
                  paidAt: new Date(),
                  updatedAt: new Date(),
                },
              }
            );

            return res.send({
              success: true,
              alreadyPaid: true,
              message: "Payment verified successfully",
            });
          }

          if (
            [
              "requires_payment_method",
              "requires_confirmation",
              "requires_action",
            ].includes(existingIntent.status)
          ) {
            paymentIntent = existingIntent;
          } else {
            await db.collection("appointments").updateOne(
              {
                _id: new ObjectId(id),
                patientEmail: req.user.email,
                paymentIntentId: existingIntent.id,
              },
              {
                $unset: {
                  paymentIntentId: "",
                },
              }
            );
          }
        } catch (error) {
          if (error.code === "resource_missing") {
            await db.collection("appointments").updateOne(
              {
                _id: new ObjectId(id),
                patientEmail: req.user.email,
                paymentIntentId: appointment.paymentIntentId,
              },
              {
                $unset: {
                  paymentIntentId: "",
                },
              }
            );
          } else {
            throw error;
          }
        }
      }

      // Create new PaymentIntent
      if (!paymentIntent) {
        paymentIntent = await stripe.paymentIntents.create({
          amount,
          currency: "bdt",
          metadata: {
            appointmentId: id,
            patientEmail: req.user.email,
          },
        });

        const updateResult = await db.collection("appointments").updateOne(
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

        if (updateResult.matchedCount === 0) {
          return res.status(409).send({
            success: false,
            message: "Appointment payment could not be initialized",
          });
        }
      }

      return res.send({
        success: true,
        clientSecret: paymentIntent.client_secret,
      });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// Stripe: Verify Payment
// ============================================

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
        return res.send({
          success: true,
          message: "Appointment is already paid",
        });
      }

      if (
        appointment.status !== "pending" ||
        appointment.paymentIntentId !== paymentIntentId
      ) {
        return res.status(400).send({
          success: false,
          message: "Payment Intent does not match this appointment",
        });
      }

      const paymentIntent = await stripe.paymentIntents.retrieve(
        paymentIntentId
      );

      const expectedAmount = Math.round(Number(appointment.fee) * 100);

      if (
        paymentIntent.status !== "succeeded" ||
        paymentIntent.metadata.appointmentId !== id ||
        paymentIntent.metadata.patientEmail !== req.user.email ||
        paymentIntent.currency !== "bdt" ||
        paymentIntent.amount !== expectedAmount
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
          paymentIntentId,
          status: "pending",
          paymentStatus: "unpaid",
        },
        {
          $set: {
            paymentStatus: "paid",
            paidAt: new Date(),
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

      return res.send({
        success: true,
        message: "Payment verified successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

// ============================================
// Admin: Get All Appointments
// ============================================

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

      return res.send({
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


// ============================================
// Patient: Delete Own Pending Unpaid Appointment
// ============================================

router.delete(
  "/:id",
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

      const result = await db.collection("appointments").deleteOne({
        _id: new ObjectId(id),
        patientEmail: req.user.email,
        status: "pending",
        paymentStatus: "unpaid",
      });

      if (result.deletedCount === 0) {
        return res.status(404).send({
          success: false,
          message:
            "Appointment not found or cannot be deleted",
        });
      }

      return res.send({
        success: true,
        message: "Appointment deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);


module.exports = router;
