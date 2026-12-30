function nextgenOrigin(origin) {
    const url = new URL(origin);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) return null;
    url.port = '18889';
    return url.origin === origin ? null : url.origin;
}

function validFrame(frame, origin) {
    return frame && !frame.isDestroyed() && !frame.detached && new URL(frame.url).origin === origin;
}

module.exports = { nextgenOrigin, validFrame };
