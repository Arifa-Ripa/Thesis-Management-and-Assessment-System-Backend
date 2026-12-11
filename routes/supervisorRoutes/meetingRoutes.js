
const express = require("express");
const router = express.Router();

const {
    getAssignedGroups,
    getMeetings,
    createMeeting,
    cancelMeeting
} = require("../../controllers/teacherControllers/meetingController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

// Get groups assigned to the logged-in supervisor/co-supervisor.
router.get("/groups", getAssignedGroups);

// Get meetings.
router.get("/", getMeetings);

// Schedule a meeting.
router.post("/", createMeeting);

// Cancel a meeting.
router.patch("/:meetingId/cancel", cancelMeeting);

module.exports = router;
