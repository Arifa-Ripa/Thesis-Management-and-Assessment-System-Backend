const express = require("express");
const router = express.Router();

const {
    getStudentProfile,
    updateStudentProfile,
    changeStudentPassword
} = require("../../controllers/studentControllers/studentProfileController");

const {
    authenticateToken
} = require("../../middleware/authMiddleware");

router.get("/", authenticateToken, getStudentProfile);
router.put("/", authenticateToken, updateStudentProfile);
router.patch("/password", authenticateToken, changeStudentPassword);

module.exports = router;
