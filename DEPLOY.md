# คู่มือ Deploy บน Oracle Cloud Always Free Tier

> เอกสาร infrastructure รุ่นเดิม: คำอธิบาย JSON storage/backup และค่าใช้จ่ายด้านล่างอาจล้าสมัย ระบบปัจจุบันใช้ Supabase และต้องลง phase21 ก่อน deploy ดู [คู่มือปัจจุบัน](docs/OPERATIONS.md) เป็นหลัก

ใช้เวลาประมาณ 1-2 ชั่วโมง ค่าใช้จ่าย 0 บาท

---

## ขั้นที่ 1: สมัคร Oracle Cloud

1. ไปที่ https://www.oracle.com/cloud/free/ → กด **Start for free**
2. กรอกข้อมูล เลือก **Home Region** ที่ใกล้ไทย เช่น **Singapore** หรือ **Japan (Tokyo)**
   - ⚠️ Home Region เปลี่ยนทีหลังไม่ได้ และ VM ฟรีสร้างได้เฉพาะใน Home Region
3. ยืนยันบัตรเครดิต/เดบิต (ตัดยอด ~1 USD แล้วคืน ไม่มีการเรียกเก็บถ้าใช้แค่ Always Free)
4. รอบัญชี active (อาจใช้เวลาหลายชั่วโมง)

## ขั้นที่ 2: สร้าง VM (x86 Always Free — VM.Standard.E2.1.Micro)

1. เมนู ☰ → **Compute → Instances → Create instance**
2. ตั้งชื่อ เช่น `hr-chatbot`
3. **Image**: เลือก **Ubuntu 24.04** (amd64)
4. **Shape**: กด Change shape → **Standard (x86) → VM.Standard.E2.1.Micro**
   - ต้องเห็นป้าย **Always Free-eligible**
   - ⚠️ shape นี้มีแค่ **1 OCPU / 1 GB RAM** — เพียงพอสำหรับรัน container แต่ **ไม่พอสำหรับ `next build`**
     ดู **ขั้นที่ 4.1 (เพิ่ม swap)** ก่อน build เสมอ มิฉะนั้น process อาจถูก OOM-kill
   - ถ้า A1.Flex (ARM, แรงกว่า) มีคิวว่างวันหลัง สามารถย้ายไปใช้ A1 แทนได้ทีหลัง (เลือก image เป็น aarch64)
5. **SSH keys**: เลือก Generate key pair → **ดาวน์โหลด private key เก็บไว้** (ไฟล์ .key)
6. กด **Create**
   - shape x86 นี้มักไม่เจอปัญหา "Out of capacity" เหมือน A1.Flex
7. จด **Public IP** ของเครื่องไว้

## ขั้นที่ 3: เปิด Port (ต้องทำ 2 ชั้น!)

Oracle ปิด port ไว้ทั้งในระบบ cloud และในตัว OS — ต้องเปิดทั้งคู่

**ชั้นที่ 1 — Security List (หน้าเว็บ Oracle):**

1. หน้า Instance → กดลิงก์ **Subnet** → กด **Security List** (Default)
2. **Add Ingress Rules** เพิ่ม 2 กฎ:
   - Source CIDR `0.0.0.0/0`, Protocol TCP, Destination Port `80`
   - Source CIDR `0.0.0.0/0`, Protocol TCP, Destination Port `443`

**ชั้นที่ 2 — iptables ในเครื่อง (ทำหลัง SSH เข้าไปแล้ว ขั้นที่ 4):**

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

## ขั้นที่ 4: SSH เข้าเครื่อง + ติดตั้ง Docker

```bash
# จากเครื่องคุณ (Windows ใช้ PowerShell ได้เลย)
ssh -i path\to\private.key ubuntu@<PUBLIC_IP>
```

ติดตั้ง Docker:

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit   # ออกแล้ว ssh เข้าใหม่ เพื่อให้สิทธิ์ docker มีผล
```

## ขั้นที่ 4.1: เพิ่ม Swap (จำเป็นสำหรับ E2.1.Micro — 1 GB RAM)

เครื่อง 1 GB RAM ไม่พอสำหรับ `next build` — ต้องเพิ่ม swap ก่อน ไม่งั้น build อาจถูก kill กลางทาง:

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h   # ตรวจว่าเห็น swap 4.0G
```

## ขั้นที่ 5: นำโค้ดขึ้นเครื่อง

ทางเลือก ก) ถ้าโค้ดอยู่บน GitHub:

```bash
git clone https://github.com/<คุณ>/hr-ai-chatbot.git
cd hr-ai-chatbot
```

ทางเลือก ข) อัพโหลดตรงจากเครื่องคุณ (PowerShell ในโฟลเดอร์โปรเจกต์):

```powershell
scp -i path\to\private.key -r . ubuntu@<PUBLIC_IP>:~/hr-ai-chatbot
```

(ไม่ต้องอัพ `node_modules` — ลบทิ้งก่อน หรือใช้ git จะสะอาดกว่า)

## ขั้นที่ 6: ตั้งค่า + รัน

```bash
cd ~/hr-ai-chatbot
cp .env.example .env.local
nano .env.local    # ใส่ GEMINI_API_KEY, JWT_SECRET (และ LINE keys ถ้าใช้)
```

สร้าง JWT_SECRET แบบสุ่ม:

```bash
openssl rand -hex 32
```

รัน:

```bash
docker compose up -d --build
docker compose logs -f   # ดู log (Ctrl+C เพื่อออก)
```

ทดสอบ: เปิด `http://<PUBLIC_IP>:3000` ควรเห็นหน้า login
(ถ้ายังไม่ได้เปิด port 3000 ใน Security List ให้ทดสอบจากในเครื่อง: `curl http://localhost:3000`)

## ขั้นที่ 7: โดเมน + HTTPS (จำเป็นถ้าใช้ LINE)

LINE webhook บังคับ HTTPS จึงต้องมีโดเมน (โดเมนฟรีใช้ DuckDNS ได้ หรือซื้อโดเมนถูก ๆ)

1. ชี้ DNS A record ของโดเมน → Public IP ของ VM
2. ใช้ **Caddy** เป็น reverse proxy (ออกใบรับรอง HTTPS ให้อัตโนมัติ):

แก้ `docker-compose.yml` เพิ่ม service caddy:

```yaml
services:
  hr-chatbot:
    build: .
    env_file:
      - .env.local
    volumes:
      - ./data:/app/data
    restart: unless-stopped
    # ลบ ports: ออก — ให้เข้าผ่าน caddy เท่านั้น

  caddy:
    image: caddy:2-alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
    restart: unless-stopped

volumes:
  caddy_data:
```

สร้างไฟล์ `Caddyfile`:

```
hr.yourdomain.com {
    reverse_proxy hr-chatbot:3000
}
```

แล้ว `docker compose up -d --build` ใหม่ → เปิด `https://hr.yourdomain.com` ได้เลย

## ขั้นที่ 8: ตั้งค่า LINE Bot

1. https://developers.line.biz/console/ → สร้าง **Messaging API channel**
2. คัดลอก **Channel secret** และออก **Channel access token** → ใส่ใน `.env.local` → `docker compose up -d` ใหม่
3. ตั้ง **Webhook URL**: `https://hr.yourdomain.com/api/line/webhook` → กด Verify → เปิด Use webhook
4. ปิด Auto-reply messages ในหน้า LINE Official Account Manager
5. พนักงานแอดเพื่อน เปิดแอปพนักงาน > ข้อมูลส่วนตัว > ผูกบัญชี LINE กดขอรหัส แล้วพิมพ์ `ผูก XXXX-XXXX` ใน LINE (รหัสใช้ครั้งเดียว หมดอายุ 10 นาที; คำสั่งเดิม `ลงทะเบียน` ที่ใช้รหัสผ่านปิดเป็นค่าเริ่มต้น เปิดได้ชั่วคราวด้วย `LINE_LEGACY_PASSWORD_REGISTER=1`)

## ขั้นที่ 9: สำรองข้อมูลอัตโนมัติ

ข้อมูลทั้งหมดอยู่ในโฟลเดอร์ `data/` ตั้ง cron สำรองรายวัน:

```bash
crontab -e
# เพิ่มบรรทัดนี้ — สำรองทุกตี 2 เก็บย้อนหลัง 14 วัน
0 2 * * * cd ~/hr-ai-chatbot && tar czf ~/backups/data-$(date +\%Y\%m\%d).tar.gz data/ && find ~/backups -mtime +14 -delete
```

```bash
mkdir -p ~/backups
```

## การอัพเดทแอปภายหลัง

```bash
cd ~/hr-ai-chatbot
git pull                          # หรือ scp ไฟล์ใหม่ขึ้นมา
docker compose up -d --build      # ข้อมูลใน data/ ไม่หาย เพราะ mount ไว้นอก container
```

## แก้ปัญหาที่พบบ่อย

| อาการ | สาเหตุ/วิธีแก้ |
|---|---|
| เข้าเว็บไม่ได้ | เช็ค port เปิดครบ 2 ชั้น (Security List + iptables) |
| `docker compose up --build` ค้าง/โดน kill (Killed, exit code 137) | RAM ไม่พอ — เช็คว่าเพิ่ม swap แล้ว (ขั้นที่ 4.1) และดูด้วย `free -h` |
| Out of capacity ตอนสร้าง VM (เฉพาะ A1.Flex/ARM) | เครื่อง ARM เต็ม — ลองใหม่หลายครั้ง/เปลี่ยน AD หรือใช้ E2.1.Micro (x86) แทน |
| LINE Verify ไม่ผ่าน | ต้องเป็น HTTPS และ container รันอยู่ (`docker compose ps`) |
| อัพโหลดเอกสารแล้วหายหลัง redeploy | เช็คว่า `volumes: ./data:/app/data` อยู่ใน compose |
| AI ไม่ตอบจากเอกสาร | เช็ค GEMINI_API_KEY ใน `.env.local` และดู `docker compose logs` |

## รหัสผ่านชั่วคราว (บังคับเปลี่ยนตอนเข้าครั้งแรก)

- รัน migration `supabase/migrations/20261211_must_change_password.sql` **ก่อน deploy** (ถ้ายังไม่รัน การสร้าง/นำเข้าพนักงานจะ error)
- พนักงานใหม่ที่ HR สร้างหรือนำเข้า Excel จะได้รหัสชั่วคราวแบบสุ่ม (แสดงครั้งเดียว / ดาวน์โหลด CSV) และต้องตั้งรหัสใหม่ที่ `/change-password` ก่อนใช้งาน
- บัญชีที่มีอยู่เดิมไม่ถูกบังคับ ถ้าต้องการบังคับทุกคน: `update public.users set must_change_password = true;`


## Migration ที่ต้องรันก่อน deploy ชุดนี้ (เรียงตามนี้)

1. `supabase/migrations/20261211_shifts_unique_employee_date.sql` — ลบกะซ้ำ (เก็บแถวล่าสุด) + unique index (เช็กก่อน: `select employee_id, shift_date, count(*) from shifts group by 1,2 having count(*) > 1;`)
2. `supabase/migrations/20261211_must_change_password.sql`
3. `supabase/migrations/20261212_manager_approval_columns.sql` — คอลัมน์ผู้อนุมัติขั้นหัวหน้า (OT/เบิกจ่าย) + backfill จากแท็กเดิม
4. `supabase/migrations/20261212_applicant_retention.sql` — ฟังก์ชัน `purge_old_applicants(days)` ไม่ทำงานเองจนกว่าจะเรียก (ระยะเวลาเก็บข้อมูลเป็นนโยบายบริษัท)

## กู้ข้อมูลจากไฟล์ส่งออก

ไฟล์จากเมนูสำรองข้อมูล (`hr-logical-export-v2`) กู้คืนด้วย:

```
node scripts/restore-logical-export.mjs <export.json>           # dry-run (ไม่เขียน)
node scripts/restore-logical-export.mjs <export.json> --apply   # upsert ตาม primary key ไม่ลบแถวอื่น
```

ตั้ง `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY` ของโปรเจกต์ปลายทางให้ถูกต้องก่อน `--apply` (ไฟล์ Storage ไม่ถูกกู้ในสคริปต์นี้)
