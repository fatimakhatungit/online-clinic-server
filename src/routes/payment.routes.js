
const express = require("express");
const Stripe = require("stripe");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

// Create Stripe Checkout Session
router.post(
  "/create-checkout-session",
  verifyToken,
  verifyRole("patient"),
  async (req, res, next) => {
    try {
      const { appointmentId } = req.body;

      if (!ObjectId.isValid(appointmentId)) {
        return res.status(400).send({
          success: false,
          message: "Invalid Appointment ID",
        });
      }

      const db = getDB();

      const appointment = await db.collection("appointments").findOne({
        _id: new ObjectId(appointmentId),
        patientEmail: req.user.email,
        status: "pending",
        paymentStatus: "unpaid",
      });

      if (!appointment) {
        return res.status(404).send({
          success: false,
          message: "Appointment not found or already paid",
        });
      }

      if (
        typeof appointment.fee !== "number" ||
        !Number.isFinite(appointment.fee) ||
        appointment.fee <= 0
      ) {
        return res.status(400).send({
          success: false,
          message: "Invalid appointment fee",
        });
      }

      const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        mode: "payment",
        line_items: [
          {
            price_data: {
              currency: "bdt",
              product_data: {
                name: `Doctor Appointment - ${appointment.doctorName}`,
              },
              unit_amount: Math.round(appointment.fee * 100),
            },
            quantity: 1,
          },
        ],
        metadata: {
          appointmentId: appointment._id.toString(),
          patientEmail: req.user.email,
        },
        success_url: `${process.env.CLIENT_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/payment-cancel`,
      });

      await db.collection("appointments").updateOne(
        {
          _id: appointment._id,
          patientEmail: req.user.email,
          paymentStatus: "unpaid",
          status: "pending",
        },
        {
          $set: {
            stripeSessionId: session.id,
            updatedAt: new Date(),
          },
        }
      );

      res.send({
        success: true,
        checkoutUrl: session.url,
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
