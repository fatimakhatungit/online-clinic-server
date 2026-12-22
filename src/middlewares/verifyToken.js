
const jwt = require("jsonwebtoken");
const { getDB } = require("../config/db");

const verifyToken = async (req, res, next) => {
  const token =
    req.cookies?.token ||
    req.headers.authorization?.split(" ")[1];

  if (!token) {
    return res.status(401).send({
      success: false,
      message: "Unauthorized - No Token",
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    return res.status(401).send({
      success: false,
      message: "Invalid or Expired Token",
    });
  }

  try {
    const db = getDB();

    const user = await db.collection("users").findOne(
      { email: decoded.email },
      {
        projection: {
          email: 1,
          role: 1,
          status: 1,
        },
      }
    );

    if (!user) {
      return res.status(401).send({
        success: false,
        message: "User Not Found",
      });
    }

    if (user.status !== "active") {
      return res.status(403).send({
        success: false,
        message: "Your Account Is Blocked or Inactive",
      });
    }

    req.user = {
      email: user.email,
      role: user.role,
    };

    next();
  } catch (error) {
    next(error);
  }
};

module.exports = verifyToken;
