import winston from 'winston';
import { DiscordTransport } from 'winston-transport-discord';

const discordTransport = new DiscordTransport({
  discord: {
    bot: {
      token: process.env.BOT1_TOKEN as string,
      channel: process.env.LOG_CHANNEL_ID as string
    }
  },
  level: 'warn'
});

const logger = winston.createLogger({
  format: winston.format.combine(
    winston.format.splat(),
    winston.format.timestamp({
      format: 'DD/MM HH:mm:ss'
    }),
    winston.format.colorize(),
    winston.format.printf((log: winston.Logform.TransformableInfo) => {
      if (log.stack) return `[${log.timestamp}] [${log.level}] ${log.stack}`;
      return `[${log.timestamp}] [${log.level}] ${log.message}`;
    })
  ),
  transports: [new winston.transports.Console(), discordTransport]
});

export default logger;
