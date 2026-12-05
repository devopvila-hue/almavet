# ============================================================
#  AlmaVet backend — imagen para desplegar con HTTPS
#  (Railway, Render, Fly.io, VPS con Docker + Caddy/Nginx)
# ============================================================
FROM node:22-alpine

# Zona horaria de Rumanía (los eventos y las fechas usan Europe/Bucharest)
ENV TZ=Europe/Bucharest
RUN apk add --no-cache tzdata && cp /usr/share/zoneinfo/Europe/Bucharest /etc/localtime

WORKDIR /app

# Dependencias primero (capa cacheada)
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev

# Código
COPY server ./server
COPY site ./site
COPY package.json ./

# Carpeta de datos (SQLite) — en producción móntala como volumen
RUN mkdir -p /app/server/data
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
