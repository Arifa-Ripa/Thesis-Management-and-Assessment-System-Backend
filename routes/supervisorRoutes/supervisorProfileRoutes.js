
const express = require("express");
const router = express.Router();

const {
    getSupervisorProfile,
    updateSupervisorProfile,
    changeSupervisorPassword
} = require("../../controllers/teacherControllers/supervisorProfileController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/", getSupervisorProfile);
router.put("/", updateSupervisorProfile);
router.patch("/password", changeSupervisorPassword);

module.exports = router;
