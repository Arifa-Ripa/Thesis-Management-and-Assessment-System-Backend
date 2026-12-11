
const express = require("express");
const router = express.Router();

const {
    getMyThesisGroups
} = require("../../controllers/teacherControllers/groupsController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

router.get("/groups-list", getMyThesisGroups);

module.exports = router;
