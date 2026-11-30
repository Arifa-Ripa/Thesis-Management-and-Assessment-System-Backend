
const express = require("express");
const router = express.Router();

const {
  getSupervisorProfile,
  updateSupervisorProfile,
  changeSupervisorPassword,
} = require("../../controllers/teacherControllers/supervisorProfileController");

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

router.get("/", authenticateToken, getSupervisorProfile);
router.put("/", authenticateToken, updateSupervisorProfile);
router.patch("/password", authenticateToken, changeSupervisorPassword);

module.exports = router;
