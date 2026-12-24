
const express = require("express");
const { ObjectId } = require("mongodb");
const { getDB } = require("../config/db");
const verifyToken = require("../middlewares/verifyToken");
const verifyRole = require("../middlewares/verifyRole");

const router = express.Router();

const WEEK_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const SLOT_DURATION = 60;

const getDhakaDate = () => {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
};

const getCurrentWeek = () => {
  const today = getDhakaDate();
  const date = new Date(`${today}T00:00:00Z`);

  const day = date.getUTCDay();
  const difference = day === 0 ? -6 : 1 - day;

  date.setUTCDate(date.getUTCDate() + difference);

  const weekStart = date.toISOString().slice(0, 10);

  const weekEndDate = new Date(date);
  weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);

  return {
    weekStart,
    weekEnd: weekEndDate.toISOString().slice(0, 10),
  };
};


// Get all active doctors

// Get all active doctors with search
router.get("/", async (req, res, next) => {
  try {
    const db = getDB();

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const filter = {
      status: "active",
    };

    if (search) {
      // Escape special regex characters
      const escapedSearch = search.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      const searchRegex = new RegExp(escapedSearch, "i");

      filter.$or = [
        { name: searchRegex },
        { email: searchRegex },
        { specialization: searchRegex },
        { qualification: searchRegex },
      ];
    }

    const doctors = await db
      .collection("doctors")
      .find(filter)
      .sort({ name: 1 })
      .toArray();

    res.send({
      success: true,
      total: doctors.length,
      doctors,
    });
  } catch (error) {
    next(error);
  }
});



// Get doctor's own schedule
router.get(
  "/my-schedule",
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

      const schedule = await db.collection("doctorSchedules").findOne({
        doctorId: doctor._id,
      });

      res.send({
        success: true,
        schedule: schedule || null,
      });
    } catch (error) {
      next(error);
    }
  }
);


// Create or update doctor's weekly schedule
router.put(
  "/my-schedule",
  verifyToken,
  verifyRole("doctor"),
  async (req, res, next) => {
    try {
      const { days } = req.body;

      if (!Array.isArray(days) || days.length === 0) {
        return res.status(400).send({
          success: false,
          message: "Please provide at least one available day",
        });
      }

      const allowedDays = new Set(WEEK_DAYS);
      const selectedDays = new Set();

      for (const item of days) {
        const { day, startTime, endTime } = item;

        if (
          !allowedDays.has(day) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) ||
          startTime >= endTime ||
          selectedDays.has(day)
        ) {
          return res.status(400).send({
            success: false,
            message: "Invalid or duplicate schedule day/time",
          });
        }

        selectedDays.add(day);
      }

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

      const scheduleData = {
        doctorId: doctor._id,
        days: days.map(({ day, startTime, endTime }) => ({
          day,
          startTime,
          endTime,
        })),
        slotDuration: SLOT_DURATION,
        updatedAt: new Date(),
      };

      await db.collection("doctorSchedules").updateOne(
        { doctorId: doctor._id },
        {
          $set: scheduleData,
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );

      const schedule = await db.collection("doctorSchedules").findOne({
        doctorId: doctor._id,
      });

      res.send({
        success: true,
        message: "Weekly schedule saved successfully",
        schedule,
      });
    } catch (error) {
      next(error);
    }
  }
);


// Get weekly schedule for homepage
router.get("/schedule/weekly", async (req, res, next) => {
  try {
    const db = getDB();

    const { weekStart, weekEnd } = getCurrentWeek();

    const doctors = await db.collection("doctors")
      .find({ status: "active" })
      .toArray();

    const doctorIds = doctors.map((doctor) => doctor._id);

    const schedules = await db.collection("doctorSchedules")
      .find({ doctorId: { $in: doctorIds } })
      .toArray();

    const appointments = await db.collection("appointments")
      .find({
        doctorId: { $in: doctorIds },
        appointmentDate: {
          $gte: weekStart,
          $lte: weekEnd,
        },
        status: { $ne: "cancelled" },
      })
      .project({
        doctorId: 1,
        appointmentDate: 1,
        appointmentTime: 1,
        status: 1,
      })
      .toArray();

    const scheduleByDoctor = new Map(
      schedules.map((schedule) => [
        schedule.doctorId.toString(),
        schedule,
      ])
    );

    const weeklyDoctors = doctors.map((doctor) => {
      const schedule = scheduleByDoctor.get(doctor._id.toString());

      const doctorDays = WEEK_DAYS.map((day, index) => {
        const date = new Date(`${weekStart}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + index);

        const appointmentDate = date.toISOString().slice(0, 10);

        const daySchedule = schedule?.days?.find(
          (item) => item.day === day
        );

        const slots = [];

        if (daySchedule) {
          const [startHour, startMinute] =
            daySchedule.startTime.split(":").map(Number);

          const [endHour, endMinute] =
            daySchedule.endTime.split(":").map(Number);

          const start = startHour * 60 + startMinute;
          const end = endHour * 60 + endMinute;

          for (
            let minutes = start;
            minutes + SLOT_DURATION <= end;
            minutes += SLOT_DURATION
          ) {
            const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
            const minute = String(minutes % 60).padStart(2, "0");

            const time = `${hour}:${minute}`;

            const appointment = appointments.find(
              (item) =>
                item.doctorId.toString() === doctor._id.toString() &&
                item.appointmentDate === appointmentDate &&
                item.appointmentTime === time
            );

            slots.push({
              time,
              range: `${time} - ${String(
                Math.floor((minutes + SLOT_DURATION) / 60)
              ).padStart(2, "0")}:${String(
                (minutes + SLOT_DURATION) % 60
              ).padStart(2, "0")}`,
              status: appointment ? "booked" : "available",
            });
          }
        }

        return {
          day,
          date: appointmentDate,
          slots,
        };
      });

      return {
        doctorId: doctor._id,
        name: doctor.name,
        specialization: doctor.specialization,
        qualification: doctor.qualification,
        days: doctorDays,
      };
    });

    res.send({
      success: true,
      weekStart,
      weekEnd,
      doctors: weeklyDoctors,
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
// Create doctor profile (Admin only)
router.post(
  "/",
  verifyToken,
  verifyRole("admin"),
  async (req, res, next) => {
    try {
      const {
        name,
        email,
        specialization,
        qualification,
        experience,
        fee,
      } = req.body;

      if (!name || !email || !specialization || !qualification) {
        return res.status(400).send({
          success: false,
          message: "Required fields are missing",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const normalizedName = name.trim();

      if (
        !Number.isFinite(Number(experience)) ||
        Number(experience) < 0 ||
        !Number.isFinite(Number(fee)) ||
        Number(fee) < 0
      ) {
        return res.status(400).send({
          success: false,
          message: "Experience and fee must be valid non-negative numbers",
        });
      }

      const db = getDB();

      // Find existing Doctor User Account
      const user = await db.collection("users").findOne({
        email: normalizedEmail,
        role: "doctor",
        status: "active",
      });

      if (!user) {
        return res.status(404).send({
          success: false,
          message: "Active doctor user account not found",
        });
      }

      // Check existing Doctor Profile
      const existingDoctor = await db.collection("doctors").findOne({
        email: normalizedEmail,
      });

      if (existingDoctor) {
        return res.status(409).send({
          success: false,
          message: "Doctor profile already exists",
        });
      }

      const doctor = {
        userId: user._id,
        name: normalizedName,
        email: normalizedEmail,
        specialization: specialization.trim(),
        qualification: qualification.trim(),
        experience: Number(experience),
        fee: Number(fee),
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("doctors").insertOne(doctor);

      res.status(201).send({
        success: true,
        message: "Doctor profile created and linked successfully",
        doctorId: result.insertedId,
        userId: user._id,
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
      const doctorId = new ObjectId(id);

      // Check whether this doctor has appointments
      const hasAppointments = await db
        .collection("appointments")
        .findOne({ doctorId: id });

      if (hasAppointments) {
        return res.status(409).send({
          success: false,
          message: "Cannot delete doctor because appointments exist.",
        });
      }

      const result = await db.collection("doctors").deleteOne({
        _id: doctorId,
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
