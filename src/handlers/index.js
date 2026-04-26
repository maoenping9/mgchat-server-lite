const { createWebSocketHandler } = require('./websocket');
const { createGatewayEventHandler } = require('./gateway-event');

module.exports = {
  createWebSocketHandler,
  createGatewayEventHandler
};
