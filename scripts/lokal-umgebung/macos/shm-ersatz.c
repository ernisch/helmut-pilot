/* Nur für die lokale Testdatenbank auf dem Mac (scripts/lokal-umgebung/werkzeuge.js, scripts/helmut-lokal.js).
 * Nach vielen Testläufen verweigert macOS jedes shmget ("Cannot allocate memory") bis zum Neustart des Rechners.
 * PostgreSQL braucht System-V-Speicher nur für ein 56 Byte großes Stück: die Startsperre gegen einen zweiten
 * Serverprozess auf demselben Datenverzeichnis. Die Daten selbst liegen ohnehin in mmap-Speicher.
 * Hier kommt auch dieses Stück aus mmap. Der Server legt es vor dem fork an, alle Kindprozesse erben es.
 * Die Sperre gegen einen zweiten Server übernimmt im Prüfstand .helmut-lokal/aktiv zusammen mit postmaster.pid.
 * Fest in das Programm postgres gebunden: initdb startet postgres über /bin/sh, und macOS entfernt dabei DYLD_*.
 * Eine eingehängte Bibliothek käme dort nie an. Der Quelltext von PostgreSQL bleibt unverändert. */
#include <sys/types.h>
#include <sys/ipc.h>
#include <sys/shm.h>
#include <sys/mman.h>
#include <errno.h>
#include <string.h>
#include <unistd.h>

/* Daran erkennt werkzeuge.js ein so gebundenes Programm. */
__attribute__((used)) const char helmut_shm_ersatz[] = "helmut-shm-ersatz-1";

#define MAX 16
static struct { int id; void *ort; size_t groesse; } stueck[MAX];

static int finde(int id) {
  for (int i = 0; i < MAX; i++) if (stueck[i].ort && stueck[i].id == id) return i;
  return -1;
}

int shmget(key_t key, size_t groesse, int flag) {
  static int laufend;
  (void)key;
  if (!(flag & IPC_CREAT)) { errno = ENOENT; return -1; }
  for (int i = 0; i < MAX; i++) {
    if (stueck[i].ort) continue;
    void *ort = mmap(NULL, groesse, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANON, -1, 0);
    if (ort == MAP_FAILED) return -1;
    stueck[i].id = (int)((getpid() & 0x3ffff) * 4096 + (++laufend & 4095));
    stueck[i].ort = ort;
    stueck[i].groesse = groesse;
    return stueck[i].id;
  }
  errno = ENOSPC;
  return -1;
}

void *shmat(int id, const void *ort, int flag) {
  (void)ort; (void)flag;
  int i = finde(id);
  if (i < 0) { errno = EINVAL; return (void *)-1; }
  return stueck[i].ort;
}

int shmdt(const void *ort) {
  for (int i = 0; ort && i < MAX; i++) if (stueck[i].ort == ort) {
    munmap(stueck[i].ort, stueck[i].groesse);
    stueck[i].ort = NULL;
    return 0;
  }
  errno = EINVAL;
  return -1;
}

/* Eine Kennung aus einem früheren Serverlauf ist hier unbekannt. PostgreSQL wertet EINVAL als "gibt es nicht mehr". */
int shmctl(int id, int befehl, struct shmid_ds *stand) {
  int i = finde(id);
  if (i < 0) { errno = EINVAL; return -1; }
  if (befehl == IPC_STAT && stand) {
    memset(stand, 0, sizeof *stand);
    stand->shm_segsz = stueck[i].groesse;
    stand->shm_nattch = 1;
  }
  return 0;
}
