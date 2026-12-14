/* The one function of <string.h> that opl3.c uses; core/opl_glue.c has it. */
#include <stddef.h>
void *memset(void *to, int value, size_t count);
