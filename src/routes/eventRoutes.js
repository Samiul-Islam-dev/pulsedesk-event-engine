import { Router } from 'express';
import { createEvent, listEvents } from '../controllers/eventController.js';

const router = Router();

router.post('/', createEvent);
router.get('/', listEvents);

export default router;
