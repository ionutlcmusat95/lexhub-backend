require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const requestsRouter = require('./routes/requests');
const messagesRouter = require('./routes/messages');
const consultantsRouter = require('./routes/consultants');
const { reviews, documents } = require('./routes/reviews-docs');
const paymentsRouter = require('./routes/payments');
const adminRouter = require('./routes/admin');
const { errorHandler, notFound } = require('./middleware/errors');

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_URL || '*', credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.get('/health', (_, res) => res.json({ ok: true, ts: new Date().toISOString() }));

app.use('/api/requests', requestsRouter);
app.use('/api/requests/:requestId/messages', messagesRouter);
app.use('/api/consultants', consultantsRouter);
app.use('/api/reviews', reviews);
app.use('/api/documents', documents);
app.use('/api/payments', paymentsRouter);
app.use('/api/admin', adminRouter);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`[LexHub API] running on http://localhost:${PORT}`));
