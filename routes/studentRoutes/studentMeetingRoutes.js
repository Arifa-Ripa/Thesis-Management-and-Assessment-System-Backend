
const express = require("express");
const router = express.Router();

const {
    getStudentMeetings,
} = require("../../controllers/studentControllers/studentMeetingController");

const {
    authenticateToken,
} = require("../../middleware/authMiddleware");

router.get(
    "/meetings",
    authenticateToken,
    getStudentMeetings
);

module.exports = router;
