
const express = require("express");
const router = express.Router();

const {
  getMyThesisGroups,
} = require("../../controllers/teacherControllers/groupsController");

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);

// Only teacher accounts can access this route
router.use((req, res, next) => {
  if (req.user.account_type !== "teacher") {
    return res.status(403).json({
      message: "Access denied. Teacher account required.",
    });
  }

  next();
});


router.get("/groups-list", getMyThesisGroups);

module.exports = router;
