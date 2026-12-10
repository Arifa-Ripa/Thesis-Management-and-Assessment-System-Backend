
const express = require("express");
const router = express.Router();

const {
    getAssignedGroups,
    getMeetings,
    createMeeting,
    cancelMeeting,
} = require("../../controllers/teacherControllers/meetingController");

const {
    authenticateToken,
} = require("../../middleware/authMiddleware");

// Get groups assigned to the logged-in supervisor/co-supervisor
router.get(
    "/groups",
    authenticateToken,
    getAssignedGroups
);

// Get all shared meetings
router.get(
    "/",
    authenticateToken,
    getMeetings
);

// Schedule a meeting
router.post(
    "/",
    authenticateToken,
    createMeeting
);

// Cancel a meeting
router.patch(
    "/:meetingId/cancel",
    authenticateToken,
    cancelMeeting
);

module.exports = router;
