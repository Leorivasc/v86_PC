/* The functions of the FM synthesizer that JavaScript calls: one chip, stereo samples. */
#include <string.h>
#include "opl3.h"

#define FRAMES 2048

static opl3_chip chip;
static int16_t samples[2 * FRAMES];

/* The volatile pointer stops the compiler from turning the loop into a call of memset. */
void *memset(void *to, int value, size_t count)
{
    volatile unsigned char *p = to;
    while (count--) *p++ = (unsigned char) value;
    return to;
}

void opl_reset(uint32_t rate)
{
    OPL3_Reset(&chip, rate);
}

void opl_write(uint32_t reg, uint32_t value)
{
    OPL3_WriteReg(&chip, (uint16_t) reg, (uint8_t) value);
}

/* Makes up to FRAMES stereo samples and returns where they are. */
int16_t *opl_generate(uint32_t count)
{
    if (count > FRAMES) count = FRAMES;
    OPL3_GenerateStream(&chip, samples, count);
    return samples;
}
