
const express = require("express");
const router = express.Router();

const {
    getCommittees
} = require("../../controllers/teacherControllers/committeeController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/", getCommittees);

module.exports = router;
