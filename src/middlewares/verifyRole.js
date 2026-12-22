
const verifyRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).send({
        success: false,
        message: "Forbidden Access",
      });
    }

    next();
  };
};

module.exports = verifyRole;
