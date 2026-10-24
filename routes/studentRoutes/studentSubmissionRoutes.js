
const express = require('express');
const { authenticateToken } = require('../../middleware/authMiddleware');

const {
  getStudentSubmissions,
  saveStudentSubmission,
} = require('../../controllers/studentControllers/studentSubmissionController');

const router = express.Router();

router.use(authenticateToken);

router.get('/', getStudentSubmissions);
router.post('/', saveStudentSubmission);

module.exports = router;
