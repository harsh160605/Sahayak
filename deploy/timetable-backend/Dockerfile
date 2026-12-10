FROM python:3.11-slim

# Install Node.js 20 LTS and curl for health checks
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
  && mkdir -p /etc/apt/keyrings \
  && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
  && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" > /etc/apt/sources.list.d/nodesource.list \
  && apt-get update && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python OR-Tools CP-SAT dependencies
COPY timetable-engine/requirements.txt /app/timetable-engine/requirements.txt
RUN pip install --no-cache-dir -r /app/timetable-engine/requirements.txt
COPY timetable-engine /app/timetable-engine

# Install Node.js Express dependencies
COPY server/package*.json /app/server/
RUN cd /app/server && npm install --omit=dev
COPY server /app/server

COPY deploy/timetable-backend/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh

ENV NODE_ENV=production
ENV PORT=5001

EXPOSE 5001

CMD ["/app/start.sh"]
